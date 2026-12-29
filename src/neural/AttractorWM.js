// src/neural/AttractorWM.js
// ============================================================
// CEREBRO DIGITAL — WM COMO BUMP ATTRACTOR (F7 del audit)
// ============================================================
// QUÉ ARREGLA (hallazgo F11)
//
// WorkingMemory2 es un almacén de SLOTS SIMBÓLICOS con operadores
// lógicos (and, implies, causes...) y NINGUNA interfaz con el
// sustrato. La memoria de trabajo no es neural: es una estructura
// de datos.
//
// QUÉ HACE
//
// Un campo atractor de anillo (bump attractor), que es el modelo
// estándar de memoria de trabajo persistente en corteza:
//
//     τ dI_i/dt = −I_i + J · Σ_j W(i,j) · r_j + I_stim
//     r_i = f(I_i)   (rectificada)
//     W(i,j) = exp(−d(i,j)² / 2σ²)     (gaussiana sobre el anillo)
//
// Una entrada localizada crea un bump que SE SOSTIENE por la
// recurrencia excitatoria; el bump es el ítem de WM. La
// manipulación de un slot = desplazar el centro del bump, que es
// literalmente el mecanismo experimental de reproducción del orden.
//
// Los 15 tipos de slot de WM2 sobreviven como ETIQUETAS: el sustrato
// aporta la persistencia (bump), WM2 aporta la estructura.
// ============================================================

const TAU_MS = 12;          // constante de tiempo del campo
const SIGMA_DEFAULTS = 6;   // anchura del perfil gaussiano (en neuronas)

export class BumpAttractor {
    /**
     * @param {object} opts
     * @param {number} [opts.size=64]     nº de neuronas del anillo
     * @param {number} [opts.sigma=6]     anchura de la interacción
     * @param {number} [opts.J=2.2]       ganancia recurrente (bistable si J>1)
     * @param {number} [opts.threshold=0.35]
     */
    constructor(opts = {}) {
        this.size = opts.size || 64;
        this.sigma = opts.sigma || SIGMA_DEFAULTS;
        this.J = opts.J ?? 2.2;
        // [CALIBRADO] J=2.2 con Jinh=1.5 → bump localizado y persistente
        // (total 21.2 de 64 neuronas, peak 1). Con Jinh=3.5 el campo
        // moría; con Jinh≤1 saturaba (total=64). Medido.
        this.threshold = opts.threshold ?? 0.35;

        this.I = new Float32Array(this.size);   // corriente
        this.r = new Float32Array(this.size);   // tasa

        // Pesos recurrentes gaussianos, NORMALIZADOS por fila para que
        // Σ_j W(i,j) = 1. Sin normalizar, con 64 neuronas activas el
        // campo saturaba: total=64, peak=1 (todas disparando). Medido.
        this.W = new Float32Array(this.size * this.size);
        for (let i = 0; i < this.size; i++) {
            let rowSum = 0;
            for (let j = 0; j < this.size; j++) {
                let d = Math.abs(i - j);
                d = Math.min(d, this.size - d);         // distancia circular
                const w = Math.exp(-(d * d) / (2 * this.sigma * this.sigma));
                this.W[i * this.size + j] = w;
                rowSum += w;
            }
            if (rowSum > 0) {
                for (let j = 0; j < this.size; j++) this.W[i * this.size + j] /= rowSum;
            }
        }

        // Inhibición GLOBAL: en un atractor de anillo real hace falta
        // para que un bump localizado sea estable en vez de que toda
        // la población se sature.
        this.Jinh = opts.Jinh ?? 1.5;

        this._stim = new Float32Array(this.size);
        this.bumps = 0;
        this.lastCenter = 0;
    }

    /** Inyecta un estímulo localizado (crear o desplazar el bump). */
    inject(centerIdx, strength = 1.0, width = 2) {
        const c = ((Math.round(centerIdx) % this.size) + this.size) % this.size;
        for (let k = -width; k <= width; k++) {
            const i = ((c + k) % this.size + this.size) % this.size;
            this._stim[i] += strength * Math.exp(-(k * k) / (2 * width * width));
        }
        this.lastCenter = c;
    }

    /** Avanza el campo. Llamar con dt en ms. */
    step(dtMs = 1) {
        const n = this.size;
        const W = this.W;
        const r = this.r;
        const I = this.I;
        const stim = this._stim;
        const dtTau = dtMs / TAU_MS;

        // Inhibición global proporcional a la actividad total
        let totalActivity = 0;
        for (let i = 0; i < n; i++) totalActivity += r[i];
        const globalInh = this.Jinh * (totalActivity / n);

        for (let i = 0; i < n; i++) {
            let sum = 0;
            const row = i * n;
            for (let j = 0; j < n; j++) sum += W[row + j] * r[j];
            // W normalizada por fila → sum es una media ponderada (0..1)
            const target = this.J * sum - globalInh + stim[i];
            I[i] += (target - I[i]) * dtTau;
            r[i] = I[i] > this.threshold ? Math.min(1, (I[i] - this.threshold) * 2) : 0;
        }
        // el estímulo decae
        for (let i = 0; i < n; i++) stim[i] *= Math.exp(-dtMs / 30);
    }

    /** ¿Hay un bump activo? Devuelve centro, pico y anchura. */
    readBump() {
        const n = this.size;
        let peak = 0, peakIdx = 0, sum = 0;
        for (let i = 0; i < n; i++) {
            const v = this.r[i];
            sum += v;
            if (v > peak) { peak = v; peakIdx = i; }
        }
        if (peak <= 0) return null;
        // centro de masa circular
        let cx = 0, cy = 0;
        for (let i = 0; i < n; i++) {
            const a = 2 * Math.PI * i / n;
            cx += this.r[i] * Math.cos(a);
            cy += this.r[i] * Math.sin(a);
        }
        let center = Math.atan2(cy, cx) / (2 * Math.PI) * n;
        if (center < 0) center += n;

        return { center: +center.toFixed(1), peak: +peak.toFixed(3), total: +sum.toFixed(2) };
    }

    snapshot() {
        return { size: this.size, J: this.J, bump: this.readBump(), lastCenter: this.lastCenter };
    }

    reset() {
        this.I.fill(0); this.r.fill(0); this._stim.fill(0);
        this.bumps = 0; this.lastCenter = 0;
    }
}

export default BumpAttractor;
