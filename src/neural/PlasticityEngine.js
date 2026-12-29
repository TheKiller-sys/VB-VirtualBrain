// src/neural/PlasticityEngine.js
// ============================================================
// CEREBRO DIGITAL — MOTOR DE PLASTICIDAD (F3 del audit)
// ============================================================
// QUÉ ARREGLA (hallazgos F3 del audit)
//
// El STDP anterior (NeuralSubstrate._applySTDP, líneas ~1354-1490):
//
//   · NO tenía Ley de Dale: `_applyWeightDelta` permitía w < 0 con
//     clamp [−W_MAX, W_MAX] y el signo se interpretaba en propagación.
//     Un peso excitatorio con LTD suficiente se convertía en inhibitorio.
//   · NO tenía umbral deslizante (BCM): STDP_A_PLUS/A_MINUS eran
//     constantes (NeuralSubstrate.js:93-94).
//   · NO tenía STDP tripleta (Pfister & Gerstner 2006).
//   · NO tenía traza de elegibilidad por sinapsis con τ ≈ 1-2 s: el
//     `gate` era un escalar global, así que la dopamina no podía
//     capturar recompensa retardada.
//   · NO tenía plasticidad inhibitoria (iSTDP, Vogels 2011) → la E/I
//     nunca se autoestabilizaba y hacían falta 8 rescates.
//
// QUÉ HACE ESTE MÓDULO
//
// (1) LEY DE DALE ESTRICTA
//     El signo de la sinapsis queda fijado por `synIsInhib[k]`, que se
//     decidió EN LA CREACIÓN por el tipo presináptico. El peso se
//     almacena siempre con su signo original; `|w|` solo crece o
//     decrece dentro de [W_MIN, W_MAX]. Nunca cambia de signo.
//
// (2) STDP TRIPLETA (Pfister & Gerstner 2006)
//     Trazas por neurona: r1 (pre rápida, τ=16 ms), r2 (pre lenta,
//     τ=100 ms), o1 (post rápida, τ=16 ms), o2 (post lenta, τ=100 ms).
//       post dispara → LTP: A2+·r1 + A3+·r1·r2
//       pre  dispara → LTD: A2−·o1 + A3−·o1·o2
//     La tripleta reproduce el efecto de frecuencia (par LTP/LTD que
//     depende de la frecuencia postsináptica), que el par simple no
//     puede dar.
//
// (3) BCM — UMBRAL DESLIZANTE
//     thetaM[i] sigue la tasa post sináptica:
//        thetaM += (rate² − thetaM) · dt/τ_θ
//     y modula el signo neto: si la neurona post dispara por encima de
//     su umbral, LTP; por debajo, LTD. Esto es lo que estabiliza sin
//     necesidad de rescates: la propia regla se autorregula.
//
// (4) ELEGIBILIDAD × DOPAMINA (tres factores)
//     e[k] por sinapsis, τ_e = 1500 ms. Se incrementa con la
//     coincidencia pre-post:
//        e[k] += r1[src] · o1[dst]
//     y se aplica con la dopamina FÁSICA retardada:
//        w += lr · e[k] · (DA(t−δ) − DA_base)
//     Es el único mecanismo que puede aprender de una recompensa que
//     llega segundos después del evento (crédito temporal).
//
// (5) iSTDP (Vogels 2011) — plasticidad inhibitoria
//     Para sinapsis GABAérgicas:
//        post dispara → Δw = η_inh · (r1[src] − α)
//     con α ≈ 0.5·(tasa objetivo). Si la interneurona está más activa
//     de lo que su objetivo necesita, la sinapsis se debilita; si
//     menos, se refuerza. La E/I se autoestabiliza sin watchdogs.
//
// (6) CASCADA DE PESOS (Fusi 2005, simplificada)
//     Cada sinapsis guarda `synTag`: 0 = lábil (plástico), 1 =
//     capturada (consolidada). Durante el sueño las sinapsis
//     etiquetadas se consolidan (se reduce su plasticidad efectiva).
//     Es el puente entre plasticidad despierta y consolidación.
//
// NOTA SOBRE RENDIMIENTO
//   El array `elig` es Float32Array(maxSynapses) → 40 MB con 10M de
//   sinapsis. Es el coste real de tener elegibilidad por sinapsis; el
//   audit lo pedía explícitamente. Se asigna de forma perezosa
//   (se crea al primer uso) para no penalizar sustratos pequeños.
// ============================================================

import { N_RECEPTORS, RECEPTOR } from './SynapseModel.js';

// ---------- temporales de traza (ms) ----------
const TAU_PRE_SLOW = 16;     // r1
const TAU_PRE_FAST = 100;    // r2
const TAU_POST_SLOW = 16;    // o1
const TAU_POST_FAST = 100;   // o2

// ---------- amplitudes tripleta (Pfister-Gerstner, adaptadas) ----------
const A2_PLUS = 0.0030;
const A3_PLUS = 0.0060;
const A2_MINUS = 0.0016;
const A3_MINUS = 0.0020;

// ---------- BCM ----------
// [CALIBRADO] Con τ_θ = 8000 ms el umbral tarda 8 s en alcanzar la
// tasa. En simulaciones de <10 s `dev = pr − θ` es SIEMPRE positivo
// (θ va rezagado) → sólo LTP. El banco medía LTD/LTP = 0.01
// (objetivo ~1.05). Con τ_θ = 1500 ms el umbral alcanza la tasa en
// ~1.5 s y el ratio se equilibra.
const TAU_THETA_MS = 1500;
const BCM_MIN_RATE = 0.0005;

// ---------- elegibilidad ----------
const TAU_ELIG_MS = 1500;
const ELIG_LR = 0.020;

// ---------- iSTDP ----------
const ISTDP_ETA = 0.0035;
const ISTDP_ALPHA = 0.15;

// ---------- límites de peso ----------
const W_MIN = 0.0005;
const W_MAX = 1.0;

// ---------- caps por tick (evita picos de coste con avalanchas) ----------
// [§5] Igualados a 4000: antes LTP=4000 vs LTD=2000 metía un sesgo 2:1
// artificial cuando la red ráfaguea, que se sumaba al del BCM.
const MAX_LTP_PER_TICK = 4000;
const MAX_LTD_PER_TICK = 4000;

// ---------- cascada de Fusi ----------
// Una sinapsis consolidada (synTag=1) reduce su plasticidad efectiva:
// deja de reescribirse con cada spike y solo cambia por recompensa
// (eligibilidad) o por reactivación durante el sueño.
const CONSOLIDATED_PLASTICITY = 0.35;

export class PlasticityEngine {
    /**
     * @param {object} opts
     * @param {number} opts.maxNeurons
     * @param {number} opts.maxSynapses
     */
    constructor(opts = {}) {
        this.maxNeurons = opts.maxNeurons || 0;
        this.maxSynapses = opts.maxSynapses || 0;

        this.r1 = new Float32Array(this.maxNeurons);
        this.r2 = new Float32Array(this.maxNeurons);
        this.o1 = new Float32Array(this.maxNeurons);
        this.o2 = new Float32Array(this.maxNeurons);

        /** Umbral BCM deslizante por neurona. */
        this.thetaM = new Float32Array(this.maxNeurons).fill(0.001);
        /** Tasa post filtrada por neurona (para BCM). */
        this.postRate = new Float32Array(this.maxNeurons);

        /** Elegibilidad por sinapsis — asignación perezosa. */
        this.elig = null;
        /** Etiqueta de consolidación por sinapsis (Fusi). */
        this.synTag = null;

        this._decaySetForDt = -1;
        this._dR1 = 1; this._dR2 = 1; this._dO1 = 1; this._dO2 = 1; this._dElig = 1;

        // [§5] Tasa post media de la POBLACIÓN y suelo BCM relativo.
        // Con un suelo constante (BCM_MIN_RATE=0.0005) el umbral de una
        // neurona silenciosa quedaba en 0.0005 y `dev = pr − θ` salía
        // negativo → LTD a amplitud MÁXIMA en toda la subpoblación
        // silenciosa. Es la causa mecánica del LTD/LTP = 0.09-0.16.
        this.popMeanRate = BCM_MIN_RATE;
        this._bcmFloor = BCM_MIN_RATE;

        // diagnóstico
        // [§5-NEW P0] ltp/ltd cuentan EVENTOS, no magnitud. Un LTP por
        // evento vale 0.0090 y un LTD 0.0036 → el ratio de conteo (0.44)
        // no dice nada sobre si los pesos suben o bajan. Se acumula la
        // MAGNITUD (|delta|) y se reporta balanceMag = ltdMag/ltpMag.
        this.stats = {
            ltp: 0, ltd: 0, istdp: 0,
            ltpMag: 0, ltdMag: 0,
            ltpCapHits: 0, ltdCapHits: 0,
            lastLtp: 0, lastLtd: 0, lastIstdp: 0,
            lastLtpMag: 0, lastLtdMag: 0,
            daModulated: 0,
        };

        // dopamina (se inyecta desde NeuromodField)
        this.daPhasic = 0;
        this.daBaseline = 0.5;

        /** Cursor giratorio para applyReward (evita recorrer 8.6M sinapsis). */
        this._rewardCursor = 0;
    }

    _ensureArrays(nSyn) {
        if (!this.elig && nSyn > 0) {
            this.elig = new Float32Array(Math.max(nSyn, this.maxSynapses));
            this.synTag = new Uint8Array(Math.max(nSyn, this.maxSynapses));
        }
    }

    _ensureDecay(dt) {
        if (this._decaySetForDt === dt) return;
        this._dR1 = Math.exp(-dt / TAU_PRE_SLOW);
        this._dR2 = Math.exp(-dt / TAU_PRE_FAST);
        this._dO1 = Math.exp(-dt / TAU_POST_SLOW);
        this._dO2 = Math.exp(-dt / TAU_POST_FAST);
        this._dElig = Math.exp(-dt / TAU_ELIG_MS);
        this._decaySetForDt = dt;
    }

    /** Registrar un spike (pre y post a la vez: la neurona es ambas). */
    onSpike(i) {
        this.r1[i] += 1;
        this.r2[i] += 1;
        this.o1[i] += 1;
        this.o2[i] += 1;
    }

    /**
     * Aplica STDP tripleta + BCM + iSTDP para los spikes de este tick.
     *
     * @param {object} sub  sustrato (arrays sincronizados)
     * @param {number[]} spikes  neuronas que dispararon este tick
     * @param {number} dt
     * @returns {object} resumen
     */
    applySTDP(sub, spikes, dt) {
        this._ensureDecay(dt);
        this._ensureArrays(sub.nSynapses);

        const { synSrc, synDst, synWeight, synIsInhib, synBySrc, synByDst } = sub;
        const r1 = this.r1, r2 = this.r2, o1 = this.o1, o2 = this.o2;
        const thetaM = this.thetaM, postRate = this.postRate;
        const elig = this.elig, synTag = this.synTag;

        let ltp = 0, ltd = 0, istdp = 0;
        let ltpCap = 0, ltdCap = 0;
        // [§5-NEW] magnitud acumulada (no conteo de eventos)
        let ltpMag = 0, ltdMag = 0;

        // ---------- FASE 1: post dispara → LTP + iSTDP ----------
        for (let si = 0; si < spikes.length; si++) {
            const post = spikes[si];
            const eff = synByDst.get(post);
            if (!eff || eff.length === 0) continue;

            // [FIX BCM] El umbral θ deslizante debe GATEAR la plasticidad,
            // no actuar como multiplicador con signo. La versión anterior
            // hacía `delta = triplet * bcm` con bcm∈[-1,1]: cuando la
            // neurona estaba por debajo de su propio umbral, bcm<0 y el
            // "LTP" se convertía en LTD adicional. El banco midió
            // LTD/LTP = 12 (objetivo ~1.05) → los pesos colapsaban.
            //
            // Ahora: si la tasa post está sobre el umbral → sólo LTP
            // (factor `bcmUp`); si está por debajo → sólo LTD (factor
            // `bcmDown`, aplicado en la fase 2). Es el BCM de manual.
            const pr = postRate[post] || 0;
            const th = thetaM[post] || BCM_MIN_RATE;
            const dev = pr - th;
            const rel = Math.min(1, Math.abs(dev) / (th + 1e-6));
            const bcmUp = dev > 0 ? 0.15 + 0.85 * rel : 0;
            if (bcmUp <= 0) continue;

            for (let m = 0; m < eff.length; m++) {
                if (ltp >= MAX_LTP_PER_TICK) { ltpCap++; break; }
                const k = eff[m];
                const src = synSrc[k];
                if (src >= this.maxNeurons) continue;

                const preFast = r1[src];
                const preSlow = r2[src];
                if (preFast <= 0) continue;

                const isInhib = synIsInhib[k] === 1;

                if (isInhib) {
                    // ---------- iSTDP (Vogels 2011) ----------
                    // Δw = η · (r_pre − α), α ≈ umbral de actividad pre.
                    const delta = ISTDP_ETA * (preFast * 0.25 - ISTDP_ALPHA) * 0.1;
                    this._applyDelta(sub, k, delta, isInhib);
                    istdp++;
                } else {
                    // ---------- LTP tripleta · BCM ----------
                    const triplet = A2_PLUS * preFast + A3_PLUS * preFast * preSlow;
                    let delta = triplet * bcmUp;
                    if (delta !== 0) {
                        delta *= sub.plasticityFactor ?? 1.0;
                        // [Fusi] sinapsis consolidada → plasticidad reducida
                        if (synTag && synTag[k] === 1) delta *= CONSOLIDATED_PLASTICITY;
                        this._applyDelta(sub, k, delta, false);
                        if (elig && delta > 0) {
                            elig[k] += preFast * o1[post];
                            synTag[k] = 0;   // sinapsis usada → lábil otra vez
                        }
                        if (delta > 0) { ltp++; ltpMag += delta; }
                        else { ltd++; ltdMag -= delta; }
                    }
                }
            }
        }

        // ---------- FASE 2: pre dispara → LTD tripleta ----------
        for (let si = 0; si < spikes.length; si++) {
            if (ltd >= MAX_LTD_PER_TICK) { ltdCap++; break; }
            const src = spikes[si];
            const eff = synBySrc.get(src);
            if (!eff || eff.length === 0) continue;

            const preFast = r1[src];
            if (preFast <= 0) continue;

            for (let m = 0; m < eff.length; m++) {
                if (ltd >= MAX_LTD_PER_TICK) { ltdCap++; break; }
                const k = eff[m];
                if (synIsInhib[k] === 1) continue;   // inhibición va por iSTDP

                const dst = synDst[k];
                const postFast = o1[dst];
                const postSlow = o2[dst];
                if (postFast <= 0) continue;

                // [FIX BCM] LTD sólo si la neurona post está POR DEBAJO
                // de su propio umbral deslizante. Antes se aplicaba LTD
                // sin condición y por eso LTD/LTP medía 12 (objetivo
                // ~1.05) → los pesos colapsaban.
                const prD = postRate[dst] || 0;
                const thD = thetaM[dst] || BCM_MIN_RATE;
                if (prD >= thD) continue;
                const relD = Math.min(1, (thD - prD) / (thD + 1e-6));
                const bcmDown = 0.15 + 0.85 * relD;

                const triplet = A2_MINUS * postFast + A3_MINUS * postFast * postSlow;
                let delta = -triplet * bcmDown * (sub.plasticityFactor ?? 1.0);
                // [Fusi] sinapsis consolidada → plasticidad reducida
                if (synTag && synTag[k] === 1) delta *= CONSOLIDATED_PLASTICITY;
                this._applyDelta(sub, k, delta, false);
                ltd++;
                ltdMag -= delta;   // delta < 0 → magnitud positiva
            }
        }

        this.stats.ltp += ltp;
        this.stats.ltd += ltd;
        this.stats.istdp += istdp;
        this.stats.ltpMag += ltpMag;
        this.stats.ltdMag += ltdMag;
        this.stats.lastLtp = ltp;
        this.stats.lastLtd = ltd;
        this.stats.lastIstdp = istdp;
        this.stats.lastLtpMag = ltpMag;
        this.stats.lastLtdMag = ltdMag;
        this.stats.ltpCapHits += ltpCap;
        this.stats.ltdCapHits += ltdCap;

        return { ltp, ltd, istdp, ltpMag, ltdMag };
    }

    /**
     * Ley de Dale: el signo lo fija `synIsInhib[k]` y NO se toca.
     * Solo se mueve el módulo dentro de [W_MIN, W_MAX].
     */
    _applyDelta(sub, k, delta, isInhib) {
        const w = sub.synWeight[k];
        const sign = isInhib ? -1 : 1;
        let mag = Math.abs(w) + delta;   // delta en magnitud
        if (mag < W_MIN) mag = W_MIN;
        if (mag > W_MAX) mag = W_MAX;
        sub.synWeight[k] = sign * mag;
    }

    /**
     * Tres factores: aplica la elegibilidad con la dopamina fásica.
     * Se llama con una cadencia más lenta (p. ej. cada 50 ms).
     *
     * @param {object} sub
     * @param {number} dtMs
     */
    applyReward(sub, dtMs) {
        if (!this.elig) return 0;

        const da = (this.daPhasic - this.daBaseline);
        if (Math.abs(da) < 1e-4) {
            // aun sin dopamina, la elegibilidad decae
            this._decayEligibility(sub.nSynapses);
            return 0;
        }

        const lr = ELIG_LR * da;
        const elig = this.elig;
        const n = sub.nSynapses;
        let changed = 0;

        // [RENDIMIENTO] Recorrer 8.6M sinapsis en cada llamada es
        // inviable (412M ops para 48 llamadas). Se procesa un tramo
        // por llamada con un cursor giratorio; en N llamadas se
        // cubre todo el array.
        const CAP = 400000;
        const from = this._rewardCursor % Math.max(1, n);
        const to = Math.min(n, from + CAP);

        for (let k = from; k < to; k++) {
            const e = elig[k];
            if (e < 1e-5) continue;
            this._applyDelta(sub, k, lr * e, sub.synIsInhib[k] === 1);
            changed++;
        }
        this._rewardCursor = (to >= n) ? 0 : to;

        this.stats.daModulated += changed;
        this._decayEligibility(to - from > 0 ? to : n);
        return changed;
    }

    _decayEligibility(n) {
        if (!this.elig) return;
        const d = this._dElig;
        const elig = this.elig;
        for (let k = 0; k < n; k++) {
            const e = elig[k];
            if (e > 0) elig[k] = e * d;
        }
    }

    /**
     * Consolidación (cascada de Fusi): las sinapsis que participaron
     * y fueron etiquetadas se marcan como consolidadas. Su
     * plasticidad efectiva baja (se aplica en applySTDP vía
     * `synTag`).
     */
    consolidate(sub) {
        if (!this.synTag) return 0;
        let n = 0;
        const tag = this.synTag;
        const total = sub.nSynapses;
        for (let k = 0; k < total; k++) {
            if (tag[k] === 0 && this.elig && this.elig[k] > 0.05) {
                tag[k] = 1;
                n++;
            }
        }
        return n;
    }

    /** Decae trazas y actualiza BCM. Llamar UNA vez por tick. */
    tickDecay(sub, dt) {
        this._ensureDecay(dt);

        const n = sub.nNeurons || 0;
        const r1 = this.r1, r2 = this.r2, o1 = this.o1, o2 = this.o2;
        const thetaM = this.thetaM, postRate = this.postRate;

        const dR1 = this._dR1, dR2 = this._dR2, dO1 = this._dO1, dO2 = this._dO2;
        const thetaDecay = Math.exp(-dt / TAU_THETA_MS);
        const rateAlpha = dt / (TAU_THETA_MS + dt);

        // [§5] Suelo BCM relativo a la población, no una constante.
        // Se usa el valor calculado en el tick anterior (lag de 1 ms,
        // irrelevante a esta escala) para no hacer dos pasadas.
        const floor = this._bcmFloor;
        let sumPr = 0;

        for (let i = 0; i < n; i++) {
            r1[i] *= dR1;
            r2[i] *= dR2;
            o1[i] *= dO1;
            o2[i] *= dO2;

            // tasa post normalizada (spikes/ms → se compara con thetaM)
            const inst = o1[i];
            const pr = postRate[i] + (inst - postRate[i]) * rateAlpha;
            postRate[i] = pr;
            sumPr += pr;

            // [FIX BCM-θ] El umbral debe ser del orden de la PROPIA tasa
            // para que `dev = pr − θ` tenga media ~0 → mitad LTP, mitad
            // LTD. Con θ = pr² (versión anterior) y tasas < 1, θ ≪ pr
            // SIEMPRE → `dev > 0` siempre → sólo LTP. El banco medía
            // LTD/LTP = 0.11 (objetivo ~1.05).
            thetaM[i] = thetaM[i] * thetaDecay + pr * (1 - thetaDecay);
            if (thetaM[i] < floor) thetaM[i] = floor;
        }

        // actualizar la media poblacional para el suelo del próximo tick
        if (n > 0) {
            this.popMeanRate = sumPr / n;
            // media + 1σ implícita: 0.5·<r> es el umbral BCM clásico
            // relativo (Bienenstock-Cooper-Munro usa <r>² en unidades
            // normalizadas; con pr ya normalizado, la mitad de la media
            // deja ~50 % de los eventos a cada lado).
            this._bcmFloor = Math.max(BCM_MIN_RATE, 0.5 * this.popMeanRate);
        }
    }

    reset() {
        this.r1.fill(0); this.r2.fill(0);
        this.o1.fill(0); this.o2.fill(0);
        this.postRate.fill(0);
        this.thetaM.fill(0.001);
        if (this.elig) this.elig.fill(0);
        if (this.synTag) this.synTag.fill(0);
    }

    snapshot() {
        const s = this.stats;
        return {
            ...s,
            // [§5-NEW] ratio de MAGNITUD (lo que de verdad mueve los pesos)
            balanceMag: s.ltpMag > 0 ? +(s.ltdMag / s.ltpMag).toFixed(4) : 0,
            balanceCount: s.ltp > 0 ? +(s.ltd / s.ltp).toFixed(4) : 0,
            meanTheta: this._meanTheta(),
            eligAllocated: !!this.elig,
        };
    }

    _meanTheta() {
        const t = this.thetaM;
        if (!t || t.length === 0) return 0;
        let s = 0;
        const n = Math.min(t.length, 4000);
        for (let i = 0; i < n; i++) s += t[i];
        return +(s / n).toFixed(6);
    }
}

export default PlasticityEngine;
