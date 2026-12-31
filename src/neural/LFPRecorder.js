// src/neural/LFPRecorder.js
// ============================================================
// CEREBRO DIGITAL — LFP / PSD / PAC real (F5, corregido §8)
// ============================================================
// QUÉ ARREGLA (hallazgo §8 de la auditoría)
//
// El PAC anterior era:
//     cross = sqrt(pTheta * pGamma);  return cross / (pTheta + pGamma);
// que es una PROPORCIÓN DE POTENCIAS acotada en 0.5 y máximo cuando
// pTheta == pGamma. No mide acoplamiento fase-amplitud de ninguna
// manera. Además `dominant` comparaba sumas de potencia por banda sin
// normalizar por ancho de banda (gamma tiene 26 bins, theta 2).
//
// QUÉ HACE AHORA
//
//  1. LFP sintético = Σ I_syn con signo (ya lo hacía).
//  2. PSD (Welch con Hann, FFT real) — igual que antes.
//  3. Bandas NORMALIZADAS POR BIN (potencia media por Hz), para que
//     "dominant" no esté sesgado por el ancho.
//  4. PAC REAL (Tort / mean-resultant-length):
//       a) señal analítica theta = FFT → se conservan solo las
//          frecuencias 4-8 Hz (multiplicadas x2) → IFFT
//          → fase instantánea φ(t) = atan2(im, re)
//       b) señal analítica gamma = igual en 30-80 Hz → envolvente
//          A(t) = sqrt(re² + im²)
//       c) MRL = |mean_t A(t)·e^{iφ(t)}| / mean_t A(t)   ∈ [0,1]
//     Un valor ~0 = sin acoplamiento; ~1 = acoplamiento perfecto.
//     El MRL de potencias iguales vale ~0.4 en el método viejo; aquí
//     se compara contra un NULO empírico (barajado de la envolvente).
//  5. Nulo de PAC: se recomputa el MRL 8 veces con la envolvente
//     rotada circularmente y se reporta la media. PAC = MRL > nulo
//     significa acoplamiento real; si MRL ≈ nulo, no hay PAC.
// ============================================================

const BANDS = Object.freeze({
    delta: [1, 4],
    theta: [4, 8],
    alpha: [8, 13],
    beta: [13, 30],
    gamma: [30, 80],
});

/** FFT radix-2 in-place. */
function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
            let t = re[i]; re[i] = re[j]; re[j] = t;
            t = im[i]; im[i] = im[j]; im[j] = t;
        }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = -2 * Math.PI / len;
        const wr = Math.cos(ang), wi = Math.sin(ang);
        for (let i = 0; i < n; i += len) {
            let cr = 1, ci = 0;
            for (let k = 0; k < len / 2; k++) {
                const ur = re[i + k], ui = im[i + k];
                const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
                const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
                re[i + k] = ur + vr; im[i + k] = ui + vi;
                re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
                const ncr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = ncr;
            }
        }
    }
}

/** IFFT via conjugado. */
function ifft(re, im) {
    const n = re.length;
    for (let i = 0; i < n; i++) im[i] = -im[i];
    fft(re, im);
    for (let i = 0; i < n; i++) {
        re[i] /= n;
        im[i] = -im[i] / n;
    }
}

export class LFPRecorder {
    constructor(opts = {}) {
        this.fsHz = opts.fsHz || 1000;
        this.windowSec = opts.windowSec || 0.5;

        const win = Math.max(64, Math.min(4096, Math.round(this.windowSec * this.fsHz)));
        this.windowSize = 1 << Math.round(Math.log2(win));
        this.buffer = new Float32Array(this.windowSize);
        this.pos = 0;
        this.filled = false;
        this.samples = 0;

        // buffers de trabajo reutilizados (evita GC en el hot path)
        this._re = new Float32Array(this.windowSize);
        this._im = new Float32Array(this.windowSize);
        this._psd = new Float32Array(this.windowSize >> 1);

        this.last = null;
        this.history = [];
    }

    record(lfpValue) {
        this.buffer[this.pos] = lfpValue;
        this.pos = (this.pos + 1) % this.windowSize;
        if (this.pos === 0) this.filled = true;
        this.samples++;
    }

    /**
     * Espectro de potencia sobre la ventana actual.
     * @returns {{bands:object, dominant:string, pac:number, ...}|null}
     */
    analyze() {
        if (!this.filled) return this.last;

        const N = this.windowSize;
        const re = this._re;
        const im = this._im;

        // reordenar cronológicamente + ventana Hann
        const chrono = new Float32Array(N);
        for (let i = 0; i < N; i++) {
            const idx = (this.pos + i) % N;
            chrono[i] = this.buffer[idx];
        }
        for (let i = 0; i < N; i++) {
            const w = 0.5 * (1 - Math.cos(2 * Math.PI * i / (N - 1)));
            re[i] = chrono[i] * w * 1e3;
            im[i] = 0;
        }
        fft(re, im);

        const df = this.fsHz / N;
        const half = N >> 1;
        const psd = this._psd;
        for (let k = 0; k < half; k++) {
            psd[k] = (re[k] * re[k] + im[k] * im[k]) / N;
        }

        // ---- potencia por banda, normalizada por nº de bins ----
        const bands = {};
        const bandsPerBin = {};
        let dominant = 'alpha';
        let maxDensity = 0;
        for (const [name, [lo, hi]] of Object.entries(BANDS)) {
            let p = 0;
            const k0 = Math.max(1, Math.floor(lo / df));
            const k1 = Math.min(half - 1, Math.ceil(hi / df));
            for (let k = k0; k <= k1; k++) p += psd[k];
            const nbins = Math.max(1, k1 - k0 + 1);
            bands[name] = p;
            bandsPerBin[name] = p / nbins;
            if (bandsPerBin[name] > maxDensity) {
                maxDensity = bandsPerBin[name];
                dominant = name;
            }
        }

        const total = Object.values(bands).reduce((a, b) => a + b, 0) || 1;
        const bandsNorm = {};
        for (const k in bands) bandsNorm[k] = +(bands[k] / total).toFixed(4);

        const densityNorm = {};
        const dTot = Object.values(bandsPerBin).reduce((a, b) => a + b, 0) || 1;
        for (const k in bandsPerBin) densityNorm[k] = +(bandsPerBin[k] / dTot).toFixed(4);

        // ---- PAC real (MRL + nulo empírico) ----
        const pacRes = this._computePAC(chrono, N, df);

        // [PR-9 / T8.1] GATING OSCILATORIO REAL.
        // Antes la banda se guardaba en oscillationDirector.band y NINGÚN
        // consumidor la leía. Aquí se deriva una ganancia de admisión
        // (theta-gamma coupling) que WM2 y ConsciousnessSystem consumen.
        //   theta relativo alto  → ventana de admisión abierta
        //   PAC real (MRL>nulo)  → acoplamiento → más admisión
        const thetaRel = +(bands.theta / total).toFixed(4);
        const coupled = pacRes.mrl > pacRes.null;
        const admissionGain = +Math.max(0, Math.min(1,
            0.20
            + Math.min(0.40, thetaRel * 2.0)
            + (coupled ? 0.25 : 0)
            + (dominant === 'theta' ? 0.15 : 0)
        )).toFixed(4);

        this.last = {
            dominant,
            admissionGain,
            thetaRel,
            thetaGammaCoupled: coupled,
            bands: bandsNorm,
            bandDensity: densityNorm,
            gammaPower: +bands.gamma.toFixed(4),
            gammaRel: +(bands.gamma / total).toFixed(4),
            pac: +pacRes.mrl.toFixed(4),
            pacNull: +pacRes.null.toFixed(4),
            pacReal: +(pacRes.mrl - pacRes.null).toFixed(4),
            pacThetaAmp: pacRes.thetaAmp,
            pacGammaAmp: pacRes.gammaAmp,
            windowSec: +(N / this.fsHz).toFixed(2),
            atSample: this.samples,
        };
        this.history.push(dominant);
        if (this.history.length > 200) this.history.shift();
        return this.last;
    }

    /**
     * Señal analítica de banda limitada por FFT.
     * Conserva las frecuencias [lo, hi] (multiplicadas x2), anula el
     * resto y aplica IFFT. Devuelve {re, im} reutilizando buffers internos.
     */
    _analytic(x, N, df, lo, hi, outRe, outIm) {
        for (let i = 0; i < N; i++) { outRe[i] = x[i]; outIm[i] = 0; }
        fft(outRe, outIm);

        const k0 = Math.max(1, Math.round(lo / df));
        const k1 = Math.min((N >> 1) - 1, Math.round(hi / df));
        for (let k = 0; k < N; k++) {
            if (k >= k0 && k <= k1) {
                outRe[k] *= 2;
                outIm[k] *= 2;
            } else {
                outRe[k] = 0;
                outIm[k] = 0;
            }
        }
        ifft(outRe, outIm);
    }

    /**
     * PAC por mean resultant length.
     *   MRL = |Σ A(t) e^{iφ(t)}| / Σ A(t)
     * con φ la fase instantánea de theta (4-8 Hz) y A la envolvente
     * de gamma (30-80 Hz). Se reporta además el nulo (envolvente
     * rotada circularmente) para que el número sea interpretable.
     */
    _computePAC(chrono, N, df) {
        const thRe = new Float32Array(N), thIm = new Float32Array(N);
        const gaRe = new Float32Array(N), gaIm = new Float32Array(N);

        this._analytic(chrono, N, df, 4, 8, thRe, thIm);
        this._analytic(chrono, N, df, 30, 80, gaRe, gaIm);

        // ignorar los bordes (artefacto de la FFT con Hann)
        const i0 = Math.floor(N * 0.15);
        const i1 = Math.ceil(N * 0.85);
        const len = Math.max(1, i1 - i0);

        const amp = new Float32Array(len);
        const phase = new Float32Array(len);
        let sumAmp = 0, sumThetaAmp = 0, sumGammaAmp = 0;
        for (let i = i0; i < i1; i++) {
            const a = Math.sqrt(gaRe[i] * gaRe[i] + gaIm[i] * gaIm[i]);
            const thA = Math.sqrt(thRe[i] * thRe[i] + thIm[i] * thIm[i]);
            amp[i - i0] = a;
            phase[i - i0] = Math.atan2(thIm[i], thRe[i]);
            sumAmp += a;
            sumThetaAmp += thA;
            sumGammaAmp += a;
        }
        if (sumAmp <= 1e-12) {
            return { mrl: 0, null: 0, thetaAmp: 0, gammaAmp: 0 };
        }

        const mrlOf = (shift) => {
            let sx = 0, sy = 0;
            for (let i = 0; i < len; i++) {
                const a = amp[(i + shift) % len];
                const ph = phase[i];
                sx += a * Math.cos(ph);
                sy += a * Math.sin(ph);
            }
            return Math.sqrt(sx * sx + sy * sy) / sumAmp;
        };

        const mrl = mrlOf(0);

        // nulo empírico: rotaciones circulares de la envolvente
        const shifts = [len >> 3, len >> 2, (len * 3) >> 3, len >> 1,
                        (len * 5) >> 3, (len * 3) >> 2, (len * 7) >> 3, len - (len >> 4)];
        let nullSum = 0;
        for (const s of shifts) nullSum += mrlOf(s);
        const nullVal = nullSum / shifts.length;

        return {
            mrl,
            null: nullVal,
            thetaAmp: +(sumThetaAmp / len).toFixed(4),
            gammaAmp: +(sumGammaAmp / len).toFixed(4),
        };
    }

    snapshot() { return this.last; }

    reset() {
        this.buffer.fill(0);
        this.pos = 0;
        this.filled = false;
        this.samples = 0;
        this.last = null;
        this.history.length = 0;
    }
}

export default LFPRecorder;
