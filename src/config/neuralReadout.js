// src/config/neuralReadout.js
// [PR-4 / T3.3] ÚNICA tabla semántica población → constructo → módulo.
// [PR-6 / T5.1] + ganancias por módulo (viven en tuning.neural.feedback.gainByModule)
// [PR-6 / T5.3] las claves de MODULATION son las claves REALES de cada module.state.
//
// Antes la semántica estaba repartida en tres sitios divergentes:
//   · tuning.neural.behavioralReadout.signals
//   · getAffectiveState()        (NeuralArchitect)
//   · getModuleModulation()      (NeuralArchitect)
//
// Este archivo es la fuente de verdad. `ref` es la frecuencia de referencia
// en Hz (cuantil p95 empírico de rateEMA×1000 medido por
// scripts/calibrate-readout.mjs). rateEMA está en spikes/ms → ×1000 = Hz.

export const READS = Object.freeze({
    fear:            { pops: ['amygdala_ce'],     ref: 8 },
    reward:          { pops: ['vta'],             ref: 6 },
    threat:          { pops: ['amygdala_la'],     ref: 6 },
    alertness:       { pops: ['brainstem_na'],    ref: 5 },
    calm:            { pops: ['brainstem_5ht'],   ref: 4 },
    focus:           { pops: ['cortex_l23'],      ref: 6 },
    memory_load:     { pops: ['hippocampus_ca1'], ref: 5 },
    motor_readiness: { pops: ['motor_cortex'],    ref: 5 },
});

/**
 * Constructos derivados: combinaciones declarativas de las señales de READS
 * más los escalares del sustrato (excitation, health, coherence).
 * `op`:
 *   product — ∏ terms × scale, recortado a [0, max]
 *   above   — max(0, term - pivot)
 *   fatigue — memoryLoad × (1 - calm × 0.5)
 * NINGUNA de estas fórmulas puede vivir ya dentro de NeuralArchitect.
 */
export const DERIVED = Object.freeze({
    neuralPanic:     { op: 'product', terms: ['fear', 'alertness'],  scale: 1.5, max: 1 },
    neuralFlow:      { op: 'product', terms: ['focus', 'calm'],     scale: 2.0, max: 1 },
    neuralAgitation: { op: 'above',   terms: ['excitation'],        pivot: 0.70 },
    neuralGrounding: { op: 'product', terms: ['calm', 'coherence'], scale: 1.5, max: 1 },
    neuralFatigue:   { op: 'fatigue', terms: ['memoryLoad', 'calm'] },
});

/**
 * Evaluador de DERIVED. Puro: recibe el mapa de señales ya leído y devuelve
 * los constructos derivados. Se usa en getAffectiveState().
 */
export function evaluateDerived(aff) {
    const out = {};
    for (const [name, spec] of Object.entries(DERIVED)) {
        const t = spec.terms.map(k => {
            const v = Number(aff?.[k]);
            return Number.isFinite(v) ? v : 0;
        });
        let v = 0;
        switch (spec.op) {
            case 'product':
                v = t.reduce((a, b) => a * b, 1) * (spec.scale ?? 1);
                if (spec.max != null) v = Math.min(spec.max, v);
                v = Math.max(0, v);
                break;
            case 'above':
                v = Math.max(0, (t[0] ?? 0) - (spec.pivot ?? 0));
                break;
            case 'fatigue':
                v = (t[0] ?? 0) * (1 - (t[1] ?? 0) * 0.5);
                break;
            default:
                v = 0;
        }
        out[name] = v;
    }
    return out;
}

/**
 * constructo → módulo → clave de modulación.
 * `thr` se fija SÓLO después de calibrate-readout (T3.2).
 *
 * `gain` es un PESO RELATIVO (0..1). La ganancia efectiva es:
 *     gain × tuning('neural.feedback.gainByModule.' + módulo) × tuning('neural.feedback.gainScale')
 * El delta se expresa en la unidad del módulo destino:
 *   emotional / cognitive / biochemical / motor / memory → escala 0..100
 *   motivation                                            → escala 0..1  (por eso gain 0.008)
 */
export const MODULATION = Object.freeze({
    emotional: {
        miedo:      { from: 'fear',           thr: 0.25, gain: 1.00 },
        ansiedad:   { from: 'alertness',      thr: 0.30, gain: 0.80 },
        alegria:    { from: 'reward',         thr: 0.30, gain: 0.90 },
        confianza:  { from: 'calm',           thr: 0.30, gain: 0.60 },
        ira:        { from: 'neuralPanic',    thr: 0.25, gain: 0.70 },
        tristeza:   { from: 'neuralFatigue',  thr: 0.30, gain: 0.50 },
        aceptacion: { from: 'neuralGrounding', thr: 0.40, gain: 0.40 },
    },
    cognitive: {
        atencion:   { from: 'focus',           thr: 0.30, gain: 1.00 },
        carga:      { from: 'alertness',       thr: 0.40, gain: 0.70 },
        fluidez:    { from: 'calm',            thr: 0.30, gain: 0.60 },
        // [PR-6 / T5.3] 'insight' NO existía en CognitiveSystem.state.
        // La clave real (medida por scripts/dump-mod-keys.mjs) es `iluminacion`.
        iluminacion: { from: 'neuralFlow',     thr: 0.30, gain: 0.50 },
        bloqueo:    { from: 'neuralAgitation', thr: 0.20, gain: 1.00 },
        fatiga:     { from: 'neuralFatigue',   thr: 0.30, gain: 0.80 },
    },
    biochemical: {
        dopamina:      { from: 'reward',      thr: 0.30, gain: 0.40 },
        cortisol:      { from: 'fear',        thr: 0.35, gain: 0.30 },
        noradrenalina: { from: 'alertness',   thr: 0.35, gain: 0.30 },
        serotonina:    { from: 'calm',        thr: 0.35, gain: 0.30 },
        gaba:          { from: 'calm',        thr: 0.40, gain: 0.20 },
        adrenalina:    { from: 'neuralPanic', thr: 0.30, gain: 0.20 },
    },
    motivation: {
        intensidadMotivacional: { from: 'reward',    thr: 0.30, gain: 0.008 },
        frustracion:            { from: 'fear',      thr: 0.40, gain: 0.006 },
        focoMotivacional:       { from: 'neuralFlow', thr: 0.40, gain: 0.006 },
    },
    motor: {
        tension:      { from: 'fear',          thr: 0.30, gain: 0.80 },
        fatiga:       { from: 'neuralFatigue', thr: 0.30, gain: 0.70 },
        coordinacion: { from: 'calm',          thr: 0.30, gain: 0.50 },
    },
    memory: {
        consolidacion:       { from: 'focus', thr: 0.30, gain: 0.80 },
        retrievalEficiencia: { from: 'calm',  thr: 0.30, gain: 0.50 },
    },
    personality: {
        extraversion: { from: 'reward', thr: 0.50, gain: 0.001 },
        neuroticismo: { from: 'fear',   thr: 0.50, gain: 0.001 },
    },
});

/** Módulos con tabla de modulación (orden estable, para trazabilidad). */
export const MODULATION_MODULES = Object.freeze(Object.keys(MODULATION));
