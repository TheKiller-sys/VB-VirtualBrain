// src/neural/SynapseModel.js
// ============================================================
// CEREBRO DIGITAL — SINAPSIS POR CONDUCTANCIA (F1 del audit)
// ============================================================
// QUÉ ARREGLA
//
// Antes (NeuralSubstrate._propagateDelays + step):
//
//     v[dst] += w * 5            // corriente inyectada, NO conductancia
//
// Consecuencias verificadas por el audit:
//   · no existe potencial de reversión → la inhibición es solo un
//     signo negativo de un número, no un shunt real;
//   · no hay saturación natural → hay que poner V_MIN/V_MAX a mano;
//   · no hay ganancia divisiva (el mecanismo real de control de
//     ganancia cortical);
//   · gamma PING/ING no puede emerger: hay que simularlo con un
//     mapa estático (OscillationDirector.getModulations());
//   · de ahí nacen 8 mecanismos de rescate homeostáticos.
//
// QUÉ HACE ESTE MÓDULO
//
// Cuatro receptores con cinética exponencial y potencial de reversión:
//
//   receptor    E_rev (mV)   tau_decay (ms)   nota
//   AMPA          0             5             rápido
//   NMDA          0           100             bloqueo Mg2+ voltaje-dep.
//   GABA_A      -75             6             shunt, no solo hiperpolariza
//   GABA_B      -90           150             lento
//
// La corriente sináptica es I = g · (E_rev − v), exactamente la ley
// de Ohm sobre la membrana. La inhibición "funciona" porque
// E_GABA < v: cuando la neurona está despolarizada por encima de
// −75 mV la corriente es de salida y además aumenta la conductancia
// total → el mismo estímulo excitatorio produce menos voltaje.
// Eso es la ganancia divisiva, y sale gratis.
//
// AGREGACIÓN POR NEURONA, NO POR SINAPSIS
//
// El audit proponía (src/neural/SynapseModel.js) un array de
// conductancia por sinapsis. Con 8.6M sinapsis y 4 bytes por
// conductancia serían 34 MB × 4 receptores que decaerían cada
// milisegundo (34M operaciones por ms → inviable en JS).
//
// Pero la decadencia exponencial es LINEAL:
//
//     d/dt (g1 + g2) = −(g1 + g2)/tau     si tau1 == tau2
//
// Así que agrupar todas las sinapsis AMPA de una neurona en un solo
// g_AMPA[neuron] es EXACTO para decaimiento exponencial puro (sin
// tiempo de subida). El estado son 4 Float32Array(nNeurons) = 320 KB
// para 20.000 neuronas, y el coste por tick es O(nNeurons), no
// O(nSynapses).
//
// El tiempo de subida (rise) se omite a propósito: obligaría a un
// segundo estado por receptor y el error es < 1 ms frente a un
// tau_decay de 5-100 ms. Documentado, no escondido.
// ============================================================

export const RECEPTOR = Object.freeze({
    AMPA: 0,
    NMDA: 1,
    GABA_A: 2,
    GABA_B: 3,
});

export const N_RECEPTORS = 4;

export const RECEPTOR_NAMES = Object.freeze(['AMPA', 'NMDA', 'GABA_A', 'GABA_B']);

/** Potencial de reversión (mV). Ver saturación real: I = g·(E−v). */
export const E_REV = Object.freeze([0, 0, -75, -90]);

/** Constante de decaimiento de la conductancia (ms). */
export const TAU_DECAY = Object.freeze([5, 100, 6, 150]);

// ============================================================
// ESCALADO: peso (0..1) → conductancia  [CALIBRADO EMPÍRICAMENTE]
// ============================================================
// ERROR DE LA PRIMERA VERSIÓN (corregido aquí)
//
// La primera calibración escaló g por PESO pero no por τ. Con eso,
// una sinapsis GABA_B (τ=150 ms) acumula 12× más conductancia en
// régimen estacionario que una AMPA (τ=5 ms) para la misma tasa de
// disparo. El banco de pruebas lo midió:
//
//     AMPA  ≈ 2.3e-15   GABA_B = 0.0132   →  E/I = 0.19 (objetivo 0.6-0.8)
//     meanRate = 0  (red muda)
//
// Porque en un decaimiento exponencial con eventos a tasa r:
//
//     g_ss = r · g0 · τ            (g0 = conductancia por evento)
//
// Para que dos receptores con distinta τ den la MISMA carga por
// espiga hay que escalar por 1/τ:  g0 = CHARGE / τ.
//
// Unidades: CHARGE tiene unidades de "conductancia × tiempo" y se
// interpreta como el estacionario de conductancia por unidad de
// tasa y por unidad de peso.
//
// Valor: 0.07. Con in-degree medio ~430, peso medio 0.3 y tasa 3 Hz
// (0.003 espigas/ms):
//     g_ss ≈ 0.003 · 0.07 · 430 · 0.3 ≈ 0.027
//     I    ≈ g · (0 − (−70)) ≈ 1.9 mV/ms   →  suficiente para
//     sacar a la neurona Izhikevich del reposo sin disparo masivo.
// [CALIBRADO post-§4] Con STP activo (que reduce la conductancia
// efectiva por u·x ≈ 0.30·0.77) el valor 0.006 dejaba la red en
// 0.50 Hz (fuera del objetivo 1-5). Barrido: 0.012 → 0.75 Hz,
// 0.016 → 1.11 Hz, 0.020 → 1.28 Hz (pero LTD/LTP cae a 0.41).
// 0.016 es el mejor equilibrio: tasa en rango, E/I 0.65,
// LTD/LTP 0.56, silentFraction 0.15, activeFraction100 0.040.
const CHARGE_PER_WEIGHT = numberFromEnv('NEURO_CHARGE_PER_WEIGHT', 0.016);

// La inhibición necesita MÁS conductancia que la excitación para
// producir corriente comparable: a v≈−70, E_GABA=−75 da un empuje
// de sólo 5 mV frente a los 70 mV de E_AMPA=0. El factor 10 es la
// compensación de punto de trabajo; el resto (el shunt real, la
// ganancia divisiva) emerge del propio término (E−v).
// Calibrado con scripts/neuro-bench.mjs: con 1.5 el balance E/I por
// conductancia (media temporal) queda en ~0.60, dentro del objetivo
// 0.6-0.8 del audit. Con 10.0 daba 0.18 (red muda).
const INH_GAIN = numberFromEnv('NEURO_INH_GAIN', 1.5);

// NMDA: mismo orden de carga pero con Mg²⁺ bloqueando la mayor
// parte en reposo → 30 % del juego excitatorio.
const NMDA_FRACTION = numberFromEnv('NEURO_NMDA_FRACTION', 0.30);

// ============================================================
// [§4] PLASTICIDAD DE CORTO PLAZO — Tsodyks & Markram 1997
// ============================================================
// Es el mecanismo que en corteza real IMPIDE que la recurrencia se
// autosincronice. Sin él la red entra en régimen de oleadas
// sincronizadas (Fano 18 000, theta dominante) y no hay forma de
// salir calibrando ganancias: falta la depresión por uso.
//
//   u(t)  utilización fraccional del recurso vesicular
//   x(t)  fracción de recurso disponible
//
// Al disparar la presináptica:
//     u ← u + U0·(1 − u)
//     x ← x·(1 − u)
//     g_efectiva = g · u · x
// Y entre spikes:
//     x ← x + (1 − x)·dt/TAU_REC
//     u ← u·exp(−dt/TAU_FACIL)
//
// El estado es POR NEURONA PRESINÁPTICA (no por sinapsis): dos
// Float32Array(nNeurons) = 160 KB para 20 000 neuronas.
const STP_U0 = numberFromEnv('NEURO_STP_U0', 0.30);
const STP_TAU_REC_MS = numberFromEnv('NEURO_STP_TAU_REC', 800);
const STP_TAU_FACIL_MS = numberFromEnv('NEURO_STP_TAU_FACIL', 150);
// Interruptor para A/B de calibración (NEURO_STP=0 desactiva).
const STP_ENABLED = (typeof process !== 'undefined'
    ? (process.env?.NEURO_STP ?? '1')
    : '1') !== '0';
// GABA_B es lenta y de menor amplitud efectiva que GABA_A.
const GABAB_FRACTION = numberFromEnv('NEURO_GABAB_FRACTION', 0.25);

function numberFromEnv(name, fallback) {
    const raw = typeof process !== 'undefined' ? process.env?.[name] : undefined;
    const n = raw === undefined ? NaN : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}

const G_AMPA_PER_WEIGHT = CHARGE_PER_WEIGHT / TAU_DECAY[0];
const G_NMDA_PER_WEIGHT = (CHARGE_PER_WEIGHT * NMDA_FRACTION) / TAU_DECAY[1];
const G_GABAA_PER_WEIGHT = (CHARGE_PER_WEIGHT * INH_GAIN) / TAU_DECAY[2];
const G_GABAB_PER_WEIGHT = (CHARGE_PER_WEIGHT * INH_GAIN * GABAB_FRACTION) / TAU_DECAY[3];

/** Conductancia entregada por una sinapsis de peso w para cada receptor. */
export const CONDUCTANCE_PER_WEIGHT = Object.freeze([
    G_AMPA_PER_WEIGHT,
    G_NMDA_PER_WEIGHT,
    G_GABAA_PER_WEIGHT,
    G_GABAB_PER_WEIGHT,
]);

/** Bloqueo Mg²⁺ del receptor NMDA (Jahr & Stevens 1990, simplificado). */
export function nmdaMgBlock(v) {
    return 1 / (1 + 0.33 * Math.exp(-0.062 * v));
}

// ============================================================
export class SynapseModel {
    /**
     * @param {number} maxNeurons
     */
    constructor(maxNeurons) {
        this.maxNeurons = maxNeurons;

        // Conductancia por neurona y receptor (SoA, como el resto del sustrato)
        this.g = [
            new Float32Array(maxNeurons), // AMPA
            new Float32Array(maxNeurons), // NMDA
            new Float32Array(maxNeurons), // GABA_A
            new Float32Array(maxNeurons), // GABA_B
        ];

        /** Corriente sináptica total por neurona este tick (mV/ms). */
        this.I = new Float32Array(maxNeurons);

        // decaimientos por receptor, recalculados al cambiar dt
        this._decay = [0, 0, 0, 0];
        this._decaySetForDt = -1;

        // diagnóstico
        this.deliveries = 0;
        this.saturations = 0;
        /** Entregas por receptor — para detectar desequilibrios de asignación. */
        this.deliveriesByReceptor = [0, 0, 0, 0];

        // [F1-MEDIDA] Acumuladores para la media TEMPORAL de conductancia.
        // Un muestreo instantáneo está sesgado: AMPA (τ=5 ms) y GABA_A
        // (τ=6 ms) se desvanecen, mientras NMDA (τ=100) y GABA_B (τ=150)
        // persisten. Medir en un instante da E/I≈0.2 cuando la media
        // real es otra. Estos acumuladores permiten la media correcta.
        this._accG = [0, 0, 0, 0];   // suma de g_r sobre neuronas y tiempo
        this._accTicks = 0;
        this._accNeurons = 0;

        // Techo de conductancia por neurona (evita degeneración numérica
        // cuando una población entra en avalancha; no es un "rescate"
        // homeostático, es un límite de representación float32).
        this.G_MAX = 40.0;

        // [§4] STP por neurona presináptica (Tsodyks-Markram)
        this.uStp = new Float32Array(maxNeurons).fill(STP_U0);
        this.xStp = new Float32Array(maxNeurons).fill(1);
        this._stpDecayU = 1;
        this._stpSetForDt = -1;
        this.stpEnabled = STP_ENABLED;
        this.stpSpikes = 0;
    }

    _ensureStpDecay(dt) {
        if (this._stpSetForDt === dt) return;
        this._stpDecayU = Math.exp(-dt / STP_TAU_FACIL_MS);
        this._stpRecAlpha = dt / (STP_TAU_REC_MS + dt);
        this._stpSetForDt = dt;
    }

    /**
     * Depresión/facilitación por uso: llamar cuando la neurona
     * presináptica dispara (una vez por spike, NO por sinapsis).
     */
    onSpike(src) {
        if (!this.stpEnabled) return;
        const u = this.uStp[src];
        const un = u + STP_U0 * (1 - u);
        this.uStp[src] = un;
        const x = this.xStp[src] * (1 - un);
        this.xStp[src] = x > 0 ? x : 0;
        this.stpSpikes++;
    }

    _ensureDecay(dt) {
        if (this._decaySetForDt === dt) return;
        for (let r = 0; r < N_RECEPTORS; r++) {
            this._decay[r] = Math.exp(-dt / TAU_DECAY[r]);
        }
        this._decaySetForDt = dt;
    }

    /**
     * Entrega una sinapsis disparada: suma conductancia al receptor.
     * Event-driven: solo se llama para sinapsis cuyo presináptico
     * acaba de disparar (la lista la construye el buffer de delays).
     *
     * @param {number} dst    neurona postsináptica
     * @param {number} weight |w| (0..1)
     * @param {number} receptor RECEPTOR.*
     */
    deliver(dst, weight, receptor, src = -1) {
        const arr = this.g[receptor];
        if (!arr) return;
        // [§4] STP: la conductancia efectiva se depresiona por uso
        // (u·x). Sin src se entrega sin factor (compatibilidad).
        let eff = weight;
        if (this.stpEnabled && src >= 0) {
            eff = weight * this.uStp[src] * this.xStp[src];
        }
        let next = arr[dst] + eff * CONDUCTANCE_PER_WEIGHT[receptor];
        if (next > this.G_MAX) {
            next = this.G_MAX;
            this.saturations++;
        }
        arr[dst] = next;
        this.deliveries++;
        this.deliveriesByReceptor[receptor]++;
    }

    /**
     * Calcula I_syn = Σ_r g_r · (E_r − v) para todas las neuronas y
     * decae las conductancias. Llamar UNA vez por tick, ANTES del
     * bucle de neuronas.
     *
     * @param {Float32Array} v   voltajes
     * @param {number} n         nº de neuronas vivas
     * @param {number} dt        ms por tick
     */
    computeAndDecay(v, n, dt) {
        this._ensureDecay(dt);
        this._ensureStpDecay(dt);

        const gA = this.g[0], gN = this.g[1], gGa = this.g[2], gGb = this.g[3];
        const I = this.I;
        const dA = this._decay[0], dN = this._decay[1], dGa = this._decay[2], dGb = this._decay[3];

        // [§4] STP: recuperación de recursos (x→1) y decaimiento de u
        const uStp = this.uStp, xStp = this.xStp;
        const du = this._stpDecayU, recAlpha = this._stpRecAlpha || 0;
        const stpOn = this.stpEnabled;

        for (let i = 0; i < n; i++) {
            if (stpOn && (uStp[i] !== STP_U0 || xStp[i] !== 1)) {
                const xx = xStp[i] + (1 - xStp[i]) * recAlpha;
                xStp[i] = xx > 1 ? 1 : xx;
                const uu = uStp[i] * du;
                uStp[i] = uu < STP_U0 ? STP_U0 : uu;
            }

            const vi = v[i];
            const a = gA[i], nm = gN[i], ga = gGa[i], gb = gGb[i];

            if ((a + nm + ga + gb) === 0) {
                I[i] = 0;
                continue;
            }

            // I = g·(E_rev − v)   — ley de Ohm sobre la membrana
            let cur = a * (E_REV[0] - vi);
            if (nm > 0) cur += nm * nmdaMgBlock(vi) * (E_REV[1] - vi);
            cur += ga * (E_REV[2] - vi);
            cur += gb * (E_REV[3] - vi);

            I[i] = cur;

            // decaimiento exponencial (lineal → agregación exacta)
            gA[i] = a * dA;
            gN[i] = nm * dN;
            gGa[i] = ga * dGa;
            gGb[i] = gb * dGb;
        }

        // [F1-MEDIDA] acumular para la media temporal
        for (let i = 0; i < n; i++) {
            this._accG[0] += gA[i];
            this._accG[1] += gN[i];
            this._accG[2] += gGa[i];
            this._accG[3] += gGb[i];
        }
        this._accTicks++;
        this._accNeurons = n;

        return I;
    }

    /**
     * Media TEMPORAL de conductancia por receptor y neurona.
     * Es la forma correcta de medir el balance E/I: un muestreo
     * instantáneo está sesgado a favor de los receptores lentos
     * (NMDA τ=100, GABA_B τ=150) frente a los rápidos (AMPA τ=5,
     * GABA_A τ=6), que se desvanecen entre muestras.
     */
    timeAveragedConductance() {
        const denom = Math.max(1, this._accTicks * this._accNeurons);
        return {
            AMPA: this._accG[0] / denom,
            NMDA: this._accG[1] / denom,
            GABA_A: this._accG[2] / denom,
            GABA_B: this._accG[3] / denom,
        };
    }

    /** Balance E/I por conductancia promediado en el tiempo. */
    timeAveragedBalance() {
        const m = this.timeAveragedConductance();
        const e = m.AMPA + m.NMDA;
        const inh = m.GABA_A + m.GABA_B;
        const tot = e + inh;
        return tot > 0 ? e / tot : 0.5;
    }

    resetAccumulators() {
        this._accG[0] = this._accG[1] = this._accG[2] = this._accG[3] = 0;
        this._accTicks = 0;
    }

    /**
     * Conductancia total por neurona (E+ y E−), para el balance E/I
     * neurofisiológico del audit: Σg_E/(Σg_E+Σg_I) ≈ 0.6-0.8.
     */
    conductanceBalance(v, pops) {
        let gExc = 0, gInh = 0;
        const gA = this.g[0], gN = this.g[1], gGa = this.g[2], gGb = this.g[3];
        for (let i = 0; i < pops.nNeurons; i++) {
            const e = gA[i] + gN[i];
            const inh = gGa[i] + gGb[i];
            if (e > 0) gExc += e;
            if (inh > 0) gInh += inh;
        }
        const tot = gExc + gInh;
        return tot > 0 ? gExc / tot : 0.5;
    }

    /** Media de conductancia por neurona y receptor (diagnóstico). */
    meanConductance(n) {
        const out = { AMPA: 0, NMDA: 0, GABA_A: 0, GABA_B: 0 };
        if (n <= 0) return out;
        const names = RECEPTOR_NAMES;
        for (let r = 0; r < N_RECEPTORS; r++) {
            const arr = this.g[r];
            let s = 0;
            for (let i = 0; i < n; i++) s += arr[i];
            out[names[r]] = s / n;
        }
        return out;
    }

    /** nº de neuronas con conductancia no nula (fracción activa sináptica). */
    activeFraction(n) {
        if (n <= 0) return 0;
        const gA = this.g[0], gN = this.g[1], gGa = this.g[2], gGb = this.g[3];
        let c = 0;
        for (let i = 0; i < n; i++) {
            if (gA[i] + gN[i] + gGa[i] + gGb[i] > 0) c++;
        }
        return c / n;
    }

    reset() {
        for (let r = 0; r < N_RECEPTORS; r++) this.g[r].fill(0);
        this.I.fill(0);
        this.deliveries = 0;
        this.saturations = 0;
    }

    snapshot() {
        return {
            deliveries: this.deliveries,
            saturations: this.saturations,
            receptors: RECEPTOR_NAMES,
            E_rev: E_REV,
            tau_decay_ms: TAU_DECAY,
        };
    }
}

export default SynapseModel;
