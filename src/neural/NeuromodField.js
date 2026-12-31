// src/neural/NeuromodField.js
// ============================================================
// CEREBRO DIGITAL — CAMPO NEUROMODULADOR POR RECEPTOR (F4)
// ============================================================
// QUÉ ARREGLA (hallazgo F14 del audit)
//
// Antes (verificado en NeuralSubstrate.js):
//     modulators = { dopamina: 0.5, serotonina: 0.5, ... }  // 10 escalares
//     _computeLearningGate():  if (dopamina > 0.6) gate *= 1.5
//
// Eso tiene tres problemas:
//   1. No hay especificidad de RECEPTOR. La dopamina actúa en D1 (excita)
//      y en D2 (inhibe) — efectos OPUESTOS con el mismo ligando.
//   2. No hay especificidad REGIONAL. DA en estriado ≠ DA en córtex.
//   3. No hay separación tónica/fásica. La fásica (burst, ~150-300 ms)
//      es la que señala recompensa; la tónica mantiene el tono.
//
// QUÉ HACE
//
// Un campo con receptores como unidades: cada receptor declara
//   · poblaciones donde se expresa
//   · tipo de efecto (ganancia excitatoria, inhibición, etc.)
//   · Ki (afinidad)
// y la ocupación se calcula con la isoterma de Hill:
//
//     occupancy = C^n / (C^n + Ki^n)          n = 2 (cooperatividad)
//
// La concentración C viene de NTKinetics (fuente ÚNICA, hallazgo F5
// del audit: había dos sistemas dopaminérgicos paralelos).
//
// El campo devuelve ganancias por población que el sustrato aplica
// multiplicativamente sobre la CONDUCTANCIA (no sobre el voltaje).
// ============================================================

/**
 * Tabla de receptores. Es la especificidad que faltaba.
 * `effect` ∈ 'exc_gain' | 'inh_gain' | 'autoreceptor' | 'plasticity'
 */
// [PR-3 / T2.2] Ki en nM (antes 0.30-0.55 sobre escala 0..1).
// Se multiplicó por 100 para compartir unidad con NTKinetics (0..100 nM).
// Invariante de escala de Hill: C^n/(C^n+Ki^n) no cambia si C y Ki se
// multiplican por el mismo factor. Test lo protege a 1e-9.
export const RECEPTORS = Object.freeze({
    D1:      { nt: 'dopamina',      Ki: 35, n: 2, effect: 'exc_gain',    pops: ['striatum', 'cortex_l23', 'cortex_l5', 'motor_cortex'], sign: +1 },
    D2:      { nt: 'dopamina',      Ki: 55, n: 2, effect: 'exc_gain',    pops: ['striatum', 'cortex_l5'], sign: -1 },
    '5HT1A': { nt: 'serotonina',    Ki: 40, n: 2, effect: 'exc_gain',    pops: ['hippocampus_ca1', 'cortex_l23', 'amygdala_la'], sign: -1 },
    '5HT2A': { nt: 'serotonina',    Ki: 45, n: 2, effect: 'exc_gain',    pops: ['cortex_l5', 'motor_cortex'], sign: +1 },
    alpha1:  { nt: 'noradrenalina', Ki: 40, n: 2, effect: 'exc_gain',    pops: ['cortex_l23', 'cortex_l5', 'thalamus_tc', 'input_sensory'], sign: +1 },
    alpha2:  { nt: 'noradrenalina', Ki: 30, n: 2, effect: 'autoreceptor', pops: ['brainstem_na'], sign: -1 },
    M1:      { nt: 'acetilcolina',  Ki: 40, n: 2, effect: 'exc_gain',    pops: ['cortex_l23', 'cortex_l5', 'hippocampus_ca1', 'hippocampus_ca3'], sign: +1 },
    GABA_A:  { nt: 'gaba',          Ki: 35, n: 2, effect: 'inh_gain',    pops: ['*'], sign: +1 },
    NMDA_Mg: { nt: 'glutamato',     Ki: 40, n: 2, effect: 'plasticity',  pops: ['cortex_l23', 'cortex_l5', 'hippocampus_ca1', 'hippocampus_ca3'], sign: +1 },
});

export class NeuromodField {
    constructor(opts = {}) {
        /** Concentración tónica por neuromodulador (0..1, desde NTKinetics). */
        this.tonic = Object.create(null);
        /** Impulso fásico (decae con τ_phasic); se suma a la tónica. */
        this.phasic = Object.create(null);
        this.tauPhasicMs = opts.tauPhasicMs || 200;

        /** Última ganancia calculada por población. */
        this.popGain = Object.create(null);
        this._lastUpdateMs = -1e9;
        this.updates = 0;
        /** Cache de ocupación por receptor (diagnóstico). */
        this.occupancy = Object.create(null);
    }

    /**
     * Fija la concentración TÓNICA en nM (clamp 0..100), desde NTKinetics.
     * [PR-3 / T2.2] Antes: clamp 0..1 → saturaba a 1.0 con bio/100.
     */
    setTonic(map) {
        for (const k in map) {
            const v = Number(map[k]);
            if (Number.isFinite(v)) this.tonic[k] = Math.max(0, Math.min(100, v));
        }
    }

    /** Dispara un pulso FÁSICO (burst de DA, ráfaga de NA...). */
    pulse(nt, amplitude = 0.5) {
        this.phasic[nt] = (this.phasic[nt] || 0) + amplitude;
    }

    /** Decae los pulsos fásicos. Llamar por tick con dt en ms. */
    decayPhasic(dtMs) {
        const d = Math.exp(-dtMs / this.tauPhasicMs);
        for (const k in this.phasic) {
            const v = this.phasic[k] * d;
            this.phasic[k] = v < 1e-5 ? 0 : v;
        }
    }

    /** Concentración efectiva = tónica + fásica. */
    concentration(nt) {
        return (this.tonic[nt] || 0) + (this.phasic[nt] || 0);
    }

    /**
     * Recalcula las ganancias por población (Hill + suma de receptores).
     * Devuelve `popGain` con { excGain, inhGain, plasticityGate }.
     */
    update() {
        const popGain = Object.create(null);
        const acc = Object.create(null);

        for (const [name, rec] of Object.entries(RECEPTORS)) {
            const c = this.concentration(rec.nt);
            const cn = Math.pow(c, rec.n);
            const kn = Math.pow(rec.Ki, rec.n);
            const occ = cn / (cn + kn);           // isoterma de Hill
            this.occupancy[name] = occ;

            for (const pop of rec.pops) {
                const key = pop;
                if (!acc[key]) acc[key] = { excGain: 1, inhGain: 1, plasticityGate: 1 };
                if (rec.effect === 'exc_gain')   acc[key].excGain *= 1 + rec.sign * occ * 0.6;
                else if (rec.effect === 'inh_gain')  acc[key].inhGain *= 1 + rec.sign * occ * 0.4;
                else if (rec.effect === 'plasticity') acc[key].plasticityGate *= 1 + rec.sign * occ * 1.2;
            }
        }

        // la población comodín '*' aplica a todas las no listadas
        const wildcard = acc['*'];
        for (const k in acc) if (k !== '*') popGain[k] = acc[k];
        if (wildcard) popGain.__wildcard = wildcard;

        this.popGain = popGain;
        this.updates++;
        return popGain;
    }

    /** Ganancia para una población concreta (cae al comodín si no está). */
    gainFor(popName) {
        return this.popGain[popName] || this.popGain.__wildcard || { excGain: 1, inhGain: 1, plasticityGate: 1 };
    }

    /** Factor de plasticidad global (para el gate de PlasticityEngine). */
    plasticityGate(popName) {
        return this.gainFor(popName).plasticityGate;
    }

    snapshot() {
        return {
            tonic: { ...this.tonic },
            phasic: { ...this.phasic },
            occupancy: { ...this.occupancy },
            updates: this.updates,
        };
    }

    reset() {
        this.tonic = Object.create(null);
        this.phasic = Object.create(null);
        this.popGain = Object.create(null);
        this.occupancy = Object.create(null);
    }
}

export default NeuromodField;
