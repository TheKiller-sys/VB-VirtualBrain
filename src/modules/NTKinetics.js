/**
 * NTKinetics.js — Neurotransmitter kinetics engine (V8.0)
 *
 * Modelo neurobiológico real:
 *  - Recaptación Michaelis-Menten (DAT/SERT/NET)
 *  - Autorreceptores Hill (D2, 5-HT1A, α2)
 *  - Metabolismo enzimático (MAO-A/B, COMT)
 *  - Farmacocinética 2 compartimentos (synaptic / tissue)
 *  - Ocupancia y desensibilización de receptores
 *
 * Refs: Torres et al. 2003, Kenakin 2014, Grace 1991, Turrigiano 2008
 *
 * ────────────────────────────────────────────────────────────────
 * [PR-3] CAMBIOS:
 *  T2.4  Los 6 NT vivos: TRANSPORTERS / METABOLISM / AUTORECEPTORS /
 *        releaseGain / receptorAvailability cubren NM_KEYS.
 *  T2.4  applyRelease con guarda de NaN (antes: amount * undefined → NaN
 *        permanente en gaba/glutamato/acetilcolina).
 *  T2.4b _receptorOccupancy usa Kd = Ki (antes Kd = Ki*3 → occ máx 0.4878
 *        < umbral 0.70 → desensibilización inalcanzable, availability ≡ 1.0).
 *        DESENSITIZATION.threshold en PORCENTAJE (0..100) sobre occ 0..1.
 * ────────────────────────────────────────────────────────────────
 */
import { NM_KEYS, clamp } from '../config/units.js';

class NTKinetics {
    constructor(initial = {}) {
        // T2.4 — inicializar los 6 desde NM_KEYS
        this.synaptic = {};
        for (const nt of NM_KEYS) this.synaptic[nt] = 50;
        Object.assign(this.synaptic, initial);
        this.tissue = { ...this.synaptic };

        // T2.4 — transportadores para los 6 (Km model-calibrated, ver units.js).
        // acetilcolina: Vmax 0 → sin transportador, se degrada por hidrólisis (AChE)
        // vía METABOLISM.
        this.TRANSPORTERS = {
            dopamina:      { Vmax: 0.85, Km: 18 },
            serotonina:    { Vmax: 0.65, Km: 14 },
            noradrenalina: { Vmax: 0.75, Km: 16 },
            gaba:          { Vmax: 1.10, Km: 12 },
            glutamato:     { Vmax: 1.60, Km: 40 },
            acetilcolina:  { Vmax: 0.00, Km: 30 },
        };

        // T2.4 — autorreceptores para los 6.
        this.AUTORECEPTORS = {
            dopamina:      { Ki: 35, n: 2.0 },
            serotonina:    { Ki: 28, n: 2.2 },
            noradrenalina: { Ki: 30, n: 1.8 },
            gaba:          { Ki: 25, n: 2.0 },
            acetilcolina:  { Ki: 20, n: 2.0 },
            glutamato:     { Ki: 30, n: 1.5 },
        };

        // T2.4 — metabolismo para los 6.
        this.METABOLISM = {
            dopamina:      0.02,
            serotonina:    0.015,
            noradrenalina: 0.025,
            gaba:          0.010,
            glutamato:     0.030,
            acetilcolina:  0.090,
        };

        this.K_DIFFUSION = 0.08;

        // T2.4 — receptorAvailability para los 6.
        this.receptorAvailability = {};
        for (const nt of NM_KEYS) this.receptorAvailability[nt] = 1.0;

        // T2.4b — umbral en PORCENTAJE sobre occ (0..1).
        // Con Ki=35: cruce en C = 0.60*35/0.40 = 52.5 nM.
        // Reposo declarado 50 nM → occ 0.588 < 0.60 → NO desensibiliza.
        // 70 nM / 300 s → occ 0.667 → drop ≈ 0.15 → availability ≈ 0.85.
        this.DESENSITIZATION = {
            onsetRate: 0.0075,
            recoveryRate: 0.00025,
            threshold: 60,
            min: 0.15,
        };

        // T2.4 — releaseGain para los 6 (antes sólo 3 → NaN en applyRelease).
        this.releaseGain = {};
        for (const nt of NM_KEYS) this.releaseGain[nt] = 1.0;

        this._lastUpdate = Date.now();
    }

    _reuptakeFlux(nt, conc) {
        const p = this.TRANSPORTERS[nt];
        if (!p) return 0;
        return (p.Vmax * conc) / (p.Km + conc);
    }

    _autoreceptorGain(nt, conc) {
        const p = this.AUTORECEPTORS[nt];
        if (!p) return 1.0;
        return 1 / (1 + Math.pow(conc / p.Ki, p.n));
    }

    /**
     * T2.4b — Kd = Ki (antes Ki*3 ⇒ occ máx 0.4878 con umbral 0.70).
     * Ahora occ(100 nM) = 100/(35+100) = 0.741 > 0.60 → desensibilización
     * alcanzable.
     */
    _receptorOccupancy(nt, conc) {
        const p = this.AUTORECEPTORS[nt];
        if (!p) return 0;
        const c = Math.max(0, conc);
        return c / (p.Ki + c);
    }

    update(dt) {
        if (!(dt > 0) || dt > 5) dt = 0.5;
        for (const nt of NM_KEYS) {
            const conc = this.synaptic[nt] ?? 50;

            const reuptake = this._reuptakeFlux(nt, conc);
            const metab = (this.METABOLISM[nt] ?? 0.02) * conc;
            const diffusion = this.K_DIFFUSION * ((this.tissue[nt] ?? 50) - conc);
            this.releaseGain[nt] = this._autoreceptorGain(nt, conc);

            const delta = -(reuptake + metab) + diffusion;
            this.synaptic[nt] = clamp(conc + delta * dt);
            this.tissue[nt]   = clamp((this.tissue[nt] ?? 50) - delta * dt);

            const occ = this._receptorOccupancy(nt, this.synaptic[nt]);
            const d = this.DESENSITIZATION;
            if (occ > d.threshold / 100) {
                this.receptorAvailability[nt] = Math.max(
                    d.min,
                    this.receptorAvailability[nt] - d.onsetRate * dt * (occ - d.threshold / 100)
                );
            } else {
                this.receptorAvailability[nt] = Math.min(
                    1.0,
                    this.receptorAvailability[nt] + d.recoveryRate * dt
                );
            }
        }
        this._lastUpdate = Date.now();
    }

    /** T2.4 — guarda de NaN: releaseGain/nt desconocido = no-op, nunca NaN. */
    applyRelease(nt, amount) {
        if (!Number.isFinite(amount)) return;
        const g = this.releaseGain[nt];
        if (!Number.isFinite(g)) return;
        const base = Number.isFinite(this.synaptic[nt]) ? this.synaptic[nt] : 50;
        this.synaptic[nt] = Math.min(100, base + amount * g);
    }

    applyModulation(nt, delta) {
        if (!Number.isFinite(delta)) return;
        const cur = Number.isFinite(this.synaptic[nt]) ? this.synaptic[nt] : 50;
        const attenuation = 1 / (1 + Math.pow(cur / 50, 1.5));
        this.synaptic[nt] = clamp(cur + delta * attenuation);
    }

    /** T2.6 — empuje directo de concentración (astrocito ↔ glutamato). */
    setConcentration(nt, v) {
        if (!Number.isFinite(v)) return;
        if (this.synaptic[nt] === undefined) return;
        this.synaptic[nt] = clamp(v);
    }

    getConcentration(nt) { return this.synaptic[nt]; }
    getTissueConcentration(nt) { return this.tissue[nt]; }
    getReceptorAvailability(nt) { return this.receptorAvailability[nt]; }
    getReleaseGain(nt) { return this.releaseGain[nt]; }

    effectiveSignal(nt) {
        return (this.synaptic[nt] ?? 50) * (this.receptorAvailability[nt] ?? 1);
    }

    snapshot() {
        return {
            synaptic: { ...this.synaptic },
            tissue: { ...this.tissue },
            receptorAvailability: { ...this.receptorAvailability },
            releaseGain: { ...this.releaseGain },
        };
    }
}

export default NTKinetics;
// También export nombrado para compatibilidad
export { NTKinetics };
