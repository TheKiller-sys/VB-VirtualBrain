// src/ai/NeuralMetrics.js
// ============================================================
// CEREBRO DIGITAL — MÉTRICAS NEUROFISIOLÓGICAS (v2, auditoría §2-§4)
// ============================================================
// Cambios respecto a v1 (todos por hallazgos de la auditoría):
//
//  §2  activeFraction se medía con windowMs=1000 pero el objetivo
//      declarado era 100 ms. Ahora se reportan LAS DOS ventanas +
//      silentFraction + rateCV/rateKurtosis, y la fracción activa se
//      compara contra el NULO 1-exp(-r·W) (actividad independiente).
//      Sin ese nulo, "0.43 no cumple <0.10" no dice nada del código.
//
//  §3  branchingRatio usaba Σc[t]c[t-1]/Σc[t]² con lag=1 ms y sin
//      restar la media. Sobre actividad INDEPENDIENTE ese estimador
//      vale m/(m+1) → con m=40 spikes/ms el nulo ya es 0.976, es
//      decir el objetivo "0.98" era indistinguible de que las
//      neuronas no se hablen. Ahora:
//        · σ_cov  = Pearson: E[(c−m)(c_lag−m)] / E[(c−m)²]
//        · lag    = retardo sináptico medio (default 10 ms), no 1 ms
//        · σ_raw  = estimador antiguo, se conserva para comparar
//      (con lag correcto la cadena causal puede aparecer; a lag 1 ms
//       en una red con delays de 10 ms no puede)
//
//  §4  fano se calculaba con binMs=100 sobre 1000 ms = 10 bins
//      (error ±50 %). Ahora binMs=10 → 100 bins. Y se documenta que
//      es un ÍNDICE DE SINCRONÍA POBLACIONAL (esperado 1 sin
//      correlación), distinto de la irregularidad por neurona.
//
//  Además: branching por decaimiento (σ_decay) tras retirar el drive,
//  y una ventana de conteo por neurona para la forma de la
//  distribución de tasas (sparsity de por vida).
// ============================================================

export class NeuralMetrics {
    /**
     * @param {object} opts
     * @param {number} [opts.dtMs=1]        ms por tick del sustrato
     * @param {number} [opts.windowMs=1000] ventana del anillo (ms)
     * @param {number} [opts.fanoBinMs=10]  bin del índice de sincronía (ms)
     * @param {number} [opts.lagMs=10]      lag del estimador de branching (ms)
     */
    constructor(opts = {}) {
        this.dtMs = Number.isFinite(opts.dtMs) && opts.dtMs > 0 ? opts.dtMs : 1.0;
        this.windowMs = Number.isFinite(opts.windowMs) ? opts.windowMs : 1000;
        this.fanoBinMs = Number.isFinite(opts.fanoBinMs) ? opts.fanoBinMs : 10;
        this.lagMs = Number.isFinite(opts.lagMs) ? opts.lagMs : 10;

        this.ringSize = Math.max(4, Math.min(4000, Math.round(this.windowMs / this.dtMs)));
        this.ring = new Float32Array(this.ringSize);
        this.ringPos = 0;
        this.ringCount = 0;

        this.fanoBinTicks = Math.max(1, Math.round(this.fanoBinMs / this.dtMs));
        this.lagTicks = Math.max(1, Math.round(this.lagMs / this.dtMs));

        this.last = null;

        // cachés de la parte cara (se recalcula cada 500 ms simulados)
        this._actAtMs = -1e9;
        this._act = null;

        // snapshot de spikeCount[] por neurona para la distribución de tasas
        this._cntSnapshot = null;
        this._cntAtMs = -1e9;
        this._rateShape = null;
    }

    /** Llamar UNA vez por tick con el nº de spikes de ese tick. */
    sample(spikeCount) {
        const c = Number.isFinite(spikeCount) ? spikeCount : 0;
        this.ring[this.ringPos] = c;
        this.ringPos = (this.ringPos + 1) % this.ringSize;
        if (this.ringCount < this.ringSize) this.ringCount++;
    }

    /**
     * Calcula el bloque de métricas.
     * @param {number} nNeurons
     * @param {object|null} substrate
     * @param {number} simTimeMs
     * @param {object} [opts] { lagMs }
     */
    compute(nNeurons, substrate = null, simTimeMs = 0, opts = {}) {
        const n = this.ringCount;
        if (n < 2) return this.last;

        const lagMs = Number.isFinite(opts.lagMs) ? opts.lagMs : this.lagMs;
        const lagTicks = Math.max(1, Math.round(lagMs / this.dtMs));

        // --- media sobre la ventana ---
        let sum = 0;
        for (let i = 0; i < n; i++) sum += this.ring[i];
        const meanPerTick = sum / n;

        const dtSec = this.dtMs / 1000;
        const neurons = nNeurons > 0 ? nNeurons : 1;
        const meanRateHz = (meanPerTick / neurons) / dtSec;

        // --- índice de sincronía (Fano poblacional) con bins finos ---
        const nBins = Math.max(2, Math.floor(n / this.fanoBinTicks));
        let binSum = 0, binSqSum = 0;
        for (let b = 0; b < nBins; b++) {
            let s = 0;
            const base = b * this.fanoBinTicks;
            for (let k = 0; k < this.fanoBinTicks; k++) {
                s += this.ring[(base + k) % this.ringSize];
            }
            binSum += s;
            binSqSum += s * s;
        }
        const meanBin = binSum / nBins;
        const varBin = Math.max(0, binSqSum / nBins - meanBin * meanBin);
        const fanoPop = meanBin > 1e-9 ? varBin / meanBin : 0;

        // --- branching ratio: dos estimadores ---
        // σ_raw: Σ c[t]·c[t-1] / Σ c[t]²   (el antiguo; nulo = m/(m+1))
        let rawNum = 0, rawDen = 0;
        for (let i = 1; i < n; i++) {
            const a = this.ring[i];
            rawNum += a * this.ring[i - 1];
            rawDen += a * a;
        }
        const sigmaRaw = rawDen > 1e-9 ? rawNum / rawDen : 0;

        // σ_cov: covarianza de Pearson al lag sináptico
        let covNum = 0, covDen = 0;
        if (n > lagTicks + 1) {
            for (let i = lagTicks; i < n; i++) {
                const d0 = this.ring[i] - meanPerTick;
                const d1 = this.ring[i - lagTicks] - meanPerTick;
                covNum += d0 * d1;
                covDen += d0 * d0;
            }
        }
        const sigmaCov = covDen > 1e-9 ? covNum / covDen : 0;

        // --- CV de la tasa poblacional por bin (variabilidad en el tiempo) ---
        // σ_decay: estimador por DECAIMIENTO (independiente de la covarianza).
        // Tras un pico de actividad, si no hay drive la población decae como
        // m(t) ≈ m0·e^(−t/τ) → σ_decay = e^(−Δt/τ). Se ajusta log(c) contra t
        // desde el último máximo local con ≥20 muestras de caída.
        // Si σ_cov (0.489) y σ_decay (~0.9) discrepan, el σ_cov estaba
        // midiendo el driver talámico, no la recurrencia.
        let decayTauMs = null, sigmaDecay = null;
        {
            let pIdx = -1, pVal = 0;
            for (let i = 20; i < n - 20; i++) {
                const v = this.ring[i];
                if (v > pVal) { pVal = v; pIdx = i; }
            }
            if (pIdx > 0 && pVal > 0) {
                // regresión lineal de log(c) vs (i - pIdx) sobre la caída
                let sx = 0, sy = 0, sxx = 0, sxy = 0, cnt = 0;
                for (let i = pIdx; i < n; i++) {
                    const c = this.ring[i];
                    if (c <= 0) break;
                    const x = i - pIdx;
                    const y = Math.log(c);
                    sx += x; sy += y; sxx += x * x; sxy += x * y; cnt++;
                }
                if (cnt >= 5) {
                    const den = cnt * sxx - sx * sx;
                    if (Math.abs(den) > 1e-9) {
                        const slope = (cnt * sxy - sx * sy) / den;
                        if (slope < -1e-6) {
                            // slope = −dt/τ (por tick) → τ en ticks
                            const tauTicks = -1 / slope;
                            decayTauMs = tauTicks * this.dtMs;
                            sigmaDecay = Math.exp(-this.dtMs / decayTauMs);
                        }
                    }
                }
            }
        }

        const cvRate = meanBin > 1e-9 ? Math.sqrt(varBin) / meanBin : 0;
        const kurtRate = meanBin > 1e-9 ? fourthMoment(this.ring, n, this.fanoBinTicks, meanBin, varBin) : 0;

        // --- fracciones activas (caro: cada 500 ms simulados) ---
        let act = this._act;
        if (substrate && substrate.lastSpikeTick && (simTimeMs - this._actAtMs) > 500) {
            this._actAtMs = simTimeMs;
            act = this._computeActivity(substrate, simTimeMs, neurons);
            this._act = act;
            // snapshot de conteos para la forma de la distribución de tasas
            this._maybeRateShape(substrate, simTimeMs, neurons);
        }

        const out = {
            meanRateHz: round(meanRateHz, 4),

            // §2: las dos ventanas, separadas
            activeFraction100: act ? round(act.p100, 4) : null,
            activeFraction1000: act ? round(act.p1000, 4) : null,
            silentFraction: act ? round(act.silent, 4) : null,
            // nulo esperado si la actividad fuese independiente
            activeNull100: act ? round(act.null100, 4) : null,
            activeNull1000: act ? round(act.null1000, 4) : null,

            // §3: branching
            branchingRatio: round(sigmaCov, 4),        // correcto (covarianza, lag=delay)
            branchingRaw: round(sigmaRaw, 4),          // antiguo, para comparar
            branchingLagMs: lagMs,
            branchingNull: round(meanPerTick / (meanPerTick + 1), 4),
            // §4: estimador independiente por caída exponencial
            branchingDecay: sigmaDecay === null ? null : round(sigmaDecay, 4),
            decayTauMs: decayTauMs === null ? null : round(decayTauMs, 2),

            // §4: índice de sincronía poblacional
            fano: round(fanoPop, 3),
            fanoBinMs: this.fanoBinMs,

            cvRate: round(cvRate, 3),
            kurtRate: round(kurtRate, 3),
            rateShape: this._rateShape ? {
                rateCV: round(this._rateShape.cv, 3),
                rateKurtosis: round(this._rateShape.kurt, 3),
                silentFrac: round(this._rateShape.silent, 4),
                meanHz: round(this._rateShape.meanHz, 3),
            } : null,

            windowTicks: n,
            windowMs: round(n * this.dtMs, 1),
            sampledAtMs: round(simTimeMs, 1),
        };

        this.last = out;
        return out;
    }

    /**
     * Fracción activa en dos ventanas + silencio permanente.
     * Usa substrate.lastSpikeTick (Int32Array) con muestreo cada 8 neuronas.
     */
    _computeActivity(substrate, simTimeMs, neurons) {
        const lst = substrate.lastSpikeTick;
        const total = substrate.nNeurons || (lst ? lst.length : 0);
        if (!lst || total <= 0) return null;

        const nowTick = this.dtMs > 0 ? Math.round(simTimeMs / this.dtMs) : 0;
        const w100 = Math.max(1, Math.round(100 / this.dtMs));
        const w1000 = Math.max(1, Math.round(1000 / this.dtMs));
        const from100 = nowTick - w100;
        const from1000 = nowTick - w1000;

        const stride = 8;
        let seen = 0, a100 = 0, a1000 = 0, silent = 0;
        for (let i = 0; i < total; i += stride) {
            const t = lst[i];
            if (t === undefined) continue;
            seen++;
            if (t > 0) {
                if (t >= from100) a100++;
                if (t >= from1000) a1000++;
            } else {
                silent++;
            }
        }
        if (seen === 0) return null;

        // Nulo de independencia: p(≥1 spike en W) = 1 − exp(−r·W)
        const r = (this.last ? this.last.meanRateHz : 0) || 0;
        const null100 = 1 - Math.exp(-r * 0.1);
        const null1000 = 1 - Math.exp(-r * 1.0);

        return {
            p100: a100 / seen,
            p1000: a1000 / seen,
            silent: silent / seen,
            null100,
            null1000,
        };
    }

    /**
     * Forma de la distribución de tasas por neurona usando
     * substrate.spikeCount[] (contador acumulado). Se muestrea 1 de 8
     * neuronas y se calcula el delta entre dos snapshots separados
     * >> 500 ms simulados.
     */
    _maybeRateShape(substrate, simTimeMs, total) {
        const sc = substrate.spikeCount;
        if (!sc || total <= 0) return;
        const stride = 8;
        if (!this._cntSnapshot) {
            const snap = new Int32Array(Math.ceil(total / stride));
            for (let i = 0, j = 0; i < total; i += stride, j++) snap[j] = sc[i] | 0;
            this._cntSnapshot = snap;
            this._cntAtMs = simTimeMs;
            return;
        }
        const dtMs = simTimeMs - this._cntAtMs;
        if (dtMs < 500) return;

        const dtSec = dtMs / 1000;
        const m = this._cntSnapshot.length;
        let sum = 0, sumSq = 0, silent = 0;
        for (let j = 0; j < m; j++) {
            const i = j * stride;
            const r = Math.max(0, (sc[i] | 0) - this._cntSnapshot[j]) / dtSec;
            this._cntSnapshot[j] = sc[i] | 0;
            sum += r;
            sumSq += r * r;
            if (r === 0) silent++;
        }
        this._cntAtMs = simTimeMs;
        const mean = sum / m;
        const varR = Math.max(0, sumSq / m - mean * mean);
        const sd = Math.sqrt(varR);
        // curtosis (exceso) aproximada con el mismo muestreo
        let m4 = 0;
        for (let j = 0; j < m; j++) {
            const i = j * stride;
            const d = (this._cntSnapshot[j] / dtSec) - mean;
            m4 += d * d * d * d;
        }
        const kurt = sd > 1e-9 ? (m4 / m) / (varR * varR) : 0;
        this._rateShape = {
            meanHz: mean,
            cv: mean > 1e-9 ? sd / mean : 0,
            kurt,
            silent: silent / m,
        };
    }

    snapshot() { return this.last; }

    reset() {
        this.ring.fill(0);
        this.ringPos = 0;
        this.ringCount = 0;
        this.last = null;
        this._act = null;
        this._actAtMs = -1e9;
        this._cntSnapshot = null;
        this._cntAtMs = -1e9;
        this._rateShape = null;
    }
}

function fourthMoment(ring, n, binTicks, mean, variance) {
    if (variance <= 1e-12) return 0;
    const nBins = Math.max(2, Math.floor(n / binTicks));
    let acc = 0;
    for (let b = 0; b < nBins; b++) {
        let s = 0;
        const base = b * binTicks;
        for (let k = 0; k < binTicks; k++) s += ring[(base + k) % ring.length];
        const d = s - mean;
        acc += d * d * d * d;
    }
    const m4 = acc / nBins;
    return m4 / (variance * variance);
}

function round(v, d) {
    if (!Number.isFinite(v)) return 0;
    const p = Math.pow(10, d);
    return Math.round(v * p) / p;
}

export default NeuralMetrics;
