// src/config/units.js
// [PR-3 / T2.1] Unidades y fuente química única.
//
// REGLA: ninguna conversión de escala fuera de este archivo.
//   · NT_SCALE      — unidades de neurotransmisor (nM, rango 0..100 model-calibrated)
//   · NM_KEYS       — los 6 neuromoduladores vivos
//   · clamp / nmToMod01 / mod01ToNm — conversiones declaradas
//   · TAU           — constantes de tiempo de desensibilización y fásico
//
// NOTA DE PROCEDENCIA (importante, no vender modelo como literatura):
//   Los Km de transportador y las Ki son MODEL-CALIBRATED sobre una escala
//   0..100, NO valores de literatura. (DAT real ≈ 2 µM; aquí Km = 18.)

export const NT_SCALE = Object.freeze({
    unit: 'nM',
    min: 0,
    max: 100,
});

/** Los 6 neuromoduladores vivos. Fuente única de la lista. */
export const NM_KEYS = Object.freeze([
    'dopamina',
    'serotonina',
    'noradrenalina',
    'gaba',
    'glutamato',
    'acetilcolina',
]);

export function clamp(v, min = NT_SCALE.min, max = NT_SCALE.max) {
    if (!Number.isFinite(v)) return min;
    return v < min ? min : (v > max ? max : v);
}

/** nM (0..100) → escala normalizada 0..1 para lectores legacy del sustrato. */
export function nmToMod01(nm) {
    return clamp((Number.isFinite(nm) ? nm : 0) / NT_SCALE.max, 0, 1);
}

/** 0..1 → nM (0..100). Para fallbacks cuando no hay fuente NTKinetics. */
export function mod01ToNm(mod01) {
    const v = Number.isFinite(mod01) ? mod01 : 0;
    return clamp(v * NT_SCALE.max, 0, 100);
}

/** Constantes de tiempo (segundos) del modelo de cinética. */
export const TAU = Object.freeze({
    /** Desensibilización de receptores (onset/recovery, unidades 1/s). */
    desensitizationOnset: 0.0075,
    desensitizationRecovery: 0.00025,
    /** Pulso fásico del campo neuromodulador (ms). */
    phasicMs: 200,

    // [PR-7 / T6.1] Estado afectivo latente (segundos).
    // El afecto core es LENTO por diseño: es el que integra, no el que reacciona.
    coreAffect: Object.freeze({
        valence: 8,
        arousal: 4,
        control: 12,
    }),

    // [PR-7 / T6.1] τ por etiqueta emocional (segundos).
    // Diferenciadas a propósito: miedo debe decaer en segundos, tristeza en horas.
    // Es la propiedad que el modelo antiguo (drift 0.015 uniforme) no tenía.
    label: Object.freeze({
        miedo: 3,       ira: 6,        sorpresa: 2,    asco: 8,
        ansiedad: 20,   frustracion: 25, verguenza: 60, culpa: 300,
        alegria: 12,    euforia: 8,     gratitud: 90,   humor: 30,
        confianza: 600, conexion: 900,  aceptacion: 600, esperanza: 1200,
        orgullo: 180,   satisfaccion: 300, realizacion: 900, bienestar: 1800,
        nostalgia: 3600, soledad: 2400, tristeza: 3600, depresion: 7200,
        envidia: 600,   estabilidad: 2400, resiliencia: 3600, sensibilidad: 3600,
    }),

    // [PR-7 / T6.2] τ del cuerpo predictivo (segundos).
    body: Object.freeze({
        tension: 4, temperatura: 20, ritmo: 2, visceral: 30,
    }),
});
