// src/config/setpoints.js
// [PR-8 / T7.3] Clamps → SET POINTS.
//
// REGLA DURA del plan: no se añade ningún clamp nuevo. Cada clamp que se toca
// lleva su set point en el mismo PR y un comentario `// [deuda] reemplaza a X`.
//
// Un set point no es un tope: es el valor al que la dinámica CONVERGE por
// realimentación. La diferencia práctica: un clamp recorta el delta cuando el
// estado ya está alto (el sistema deja de saber cuánto ha crecido); un set point
// hace que la propia dinámica tire hacia el objetivo con τ.
//
// Origen de cada número: los mismos valores que tenían los clamps, pero
// interpretados como objetivo de convergencia, no como muro.

import { tuning } from './tuning.js';

/**
 * Set points de drive (MotivationSystem). Escala 0..1.
 * Reemplaza: SATURATION_THRESHOLD 0.70 / FORCED_PULL_THRESHOLD 0.90.
 */
export const DRIVE_SETPOINTS = Object.freeze({
    CURIOSITY:     0.55,
    SOCIAL:        0.50,
    ACHIEVEMENT:   0.60,
    LEARNING:      0.55,
    PLAY:          0.45,
    EXPLORATION:   0.50,
    REST:          0.40,
    DEFAULT:       0.50,
});

/** τ (s) de convergencia del drive hacia su set point. */
export const DRIVE_TAU = Object.freeze({
    fast: 20,
    default: 60,
    slow: 180,
});

/**
 * Set points cognitivos. Escala 0..100.
 * Reemplaza: "safe ceiling 75" (CognitiveSystem).
 */
export const COGNITIVE_SETPOINTS = Object.freeze({
    atencion: 72, concentracion: 70, memoriaTrabajo: 68, razonamiento: 70,
    planificacion: 68, tomaDecisiones: 72, flexibilidad: 62, inhibicion: 70,
    aprendizaje: 70, monitoreo: 68, regulacion: 65, carga: 55,
    DEFAULT: 68,
});

/**
 * Set points metabólicos (ATP). Escala 0..maxBudget.
 * Reemplaza: WELFARE_FLOOR 40 / WELFARE_TARGET 60 / CALM_BOOST_MULTIPLIER 3.0.
 */
export const METABOLIC_SETPOINTS = Object.freeze({
    atp: 60,          // objetivo de ATP en reposo
    atpFloor: 25,     // por debajo, la dinámica de recuperación acelera (no es un muro)
    calmBoost: 2.0,   // multiplicador de recuperación en calma (antes ×3.0 en clamp)
});

/** Lee un set point con override de tuning (permite apagarlo sin tocar código). */
export function setpoint(table, key, fallback) {
    const v = tuning(`setpoints.${table}.${key}`, null);
    if (Number.isFinite(v)) return v;
    const fromTable = table === 'drive' ? DRIVE_SETPOINTS[key]
        : table === 'cognitive' ? COGNITIVE_SETPOINTS[key]
        : table === 'metabolic' ? METABOLIC_SETPOINTS[key]
        : undefined;
    if (Number.isFinite(fromTable)) return fromTable;
    return fallback;
}
