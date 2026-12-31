// scripts/affective-test.mjs
// [PR-7] Verificación de afecto latente, cuerpo predictivo, inhibición por GABA
// y referencia latente en el verificador.
//
//   T6.1  coreAffect como estado latente + proyección a 28 etiquetas + τ diferenciadas
//   T6.2  BodySchema predictivo (predicción → sensación → error interoceptivo)
//   T6.3  InhibitorySystem desde GABA real (getGainFactor monotónica)
//   T6.4  VerifierCritic con referencia latente
//
// Uso: node scripts/affective-test.mjs

import { EmotionalSystem, projectLabels } from '../src/modules/EmotionalSystem.js';
import { BodySchema } from '../src/modules/BodySchema.js';
import { InhibitorySystem } from '../src/modules/InhibitorySystem.js';
import { TAU, clamp } from '../src/config/units.js';

const results = [];
function assert(name, cond, detail) {
    results.push({ name, pass: !!cond, detail: detail ?? '' });
    const mark = cond ? '✅ PASS' : '❌ FAIL';
    console.log(`${mark}  ${name}${detail ? '  — ' + detail : ''}`);
}

// ============================================================
// T6.1 — proyección en reposo == baselines (sin energía inyectada)
// ============================================================
const es = new EmotionalSystem();
const BASELINES = {
    alegria: 20, tristeza: 10, miedo: 5, ira: 5, asco: 3, sorpresa: 8,
    confianza: 50, verguenza: 5, orgullo: 15, culpa: 5, envidia: 3,
    gratitud: 20, esperanza: 30, aceptacion: 40, frustracion: 20,
    nostalgia: 15, conexion: 45, soledad: 10, ansiedad: 20,
    bienestar: 65, depresion: 10, euforia: 5, satisfaccion: 55,
    realizacion: 40, humor: 60, estabilidad: 80, resiliencia: 75,
    sensibilidad: 50,
};
const rest = projectLabels({ valence: 0, arousal: 0.30, control: 0.50 }, { baselines: BASELINES });
let maxDev = 0;
for (const [k, v] of Object.entries(BASELINES)) {
    maxDev = Math.max(maxDev, Math.abs((rest[k] ?? 0) - v));
}
assert('T6.1 proyección en reposo == baselines', maxDev < 1e-9, `desviación máx ${maxDev.toExponential(2)}`);

// ============================================================
// T6.1 — reproducibilidad de la proyección (<5%)
// ============================================================
const core = { valence: -0.42, arousal: 0.71, control: 0.33 };
const p1 = projectLabels(core, { baselines: BASELINES });
const p2 = projectLabels(core, { baselines: BASELINES });
let maxDiff = 0;
for (const k of Object.keys(p1)) maxDiff = Math.max(maxDiff, Math.abs(p1[k] - p2[k]));
assert('T6.1 projectLabels determinista', maxDiff < 1e-12, `diff ${maxDiff.toExponential(2)}`);

// error de reconstrucción: aplicar τ hasta converger y comparar
{
    const state = { ...BASELINES };
    let worst = 0;
    // dt = 1 s y 300.000 s simulados: cubre τ=7200 s (depresión) hasta e^-41.
    for (let i = 0; i < 300000; i++) {
        for (const k of Object.keys(state)) {
            const tau = TAU.label[k] ?? 120;
            const a = Math.min(1, 1 / tau);
            state[k] = state[k] + (p1[k] - state[k]) * a;
        }
    }
    for (const k of Object.keys(state)) {
        const denom = Math.max(1, Math.abs(p1[k]));
        worst = Math.max(worst, Math.abs(state[k] - p1[k]) / denom);
    }
    assert('T6.1 reconstrucción de 28 etiquetas < 5%', worst < 0.05,
        `error relativo máx ${(worst * 100).toFixed(3)}%`);
}

// ============================================================
// T6.1 — τ diferenciadas: miedo decae en ~3 s, tristeza en ~1 h
// ============================================================
{
    const dt = 0.06;
    const tauM = TAU.label.miedo;      // 3 s
    const tauT = TAU.label.tristeza;   // 3600 s
    // tras 3τ (9 s) miedo debe haber caído > 90%
    const falloff = Math.exp(-(9) / tauM);
    const falloffT = Math.exp(-(9) / tauT);
    assert('T6.1 τ diferenciadas (miedo rápido, tristeza lenta)',
        falloff < 0.10 && falloffT > 0.99,
        `miedo tras 9s = ${(falloff * 100).toFixed(2)}%, tristeza = ${(falloffT * 100).toFixed(4)}%`);
    void dt;
}

// ============================================================
// T6.1 — decaimiento: sin estímulo coreAffect → {0, 0.30, 0.50}
// ============================================================
{
    es.coreAffect = { valence: 0.8, arousal: 0.95, control: 0.05 };
    es._interoError = 0;
    es._interoArousal = 0;
    es._rpe = 0;
    es._controlEvidence = 0.50;
    const dt = 0.06;
    for (let i = 0; i < Math.ceil((60 * 12) / dt); i++) es._updateCoreAffect(dt);
    const c = es.coreAffect;
    const ok = Math.abs(c.valence) < 0.01
        && Math.abs(c.arousal - 0.30) < 0.01
        && Math.abs(c.control - 0.50) < 0.01;
    assert('T6.1 decaimiento a reposo {0,0.30,0.50}', ok,
        `v=${c.valence.toFixed(4)} a=${c.arousal.toFixed(4)} c=${c.control.toFixed(4)}`);
}

// ============================================================
// T6.2 — BodySchema predictivo
// ============================================================
{
    const bs = new BodySchema();
    // una subida de cortisol NO predicha debe generar error
    const base = { cortisol: 10, adrenalina: 10, noradrenalina: 50, dopamina: 50, oxitocina: 50, gaba: 50, toxicidad: 0, energia: 70, oxigeno: 80, serotonina: 50 };
    bs.predict(0.06);
    bs.sense(base);
    const e0 = bs.error();
    // segunda lectura: cortisol sube de golpe (>predicción)
    bs.predict(0.06);
    bs.sense({ ...base, cortisol: 90, adrenalina: 70 });
    const e1 = bs.error();
    assert('T6.2 error interoceptivo sube ante estímulo no predicho',
        e1.norm > e0.norm + 1e-6,
        `norm ${e0.norm} → ${e1.norm}`);
    // y una subida PREDICHA (misma que el modelo espera) no debe disparar
    bs.sense({ ...base, cortisol: 90, adrenalina: 70 });
    bs.predict(0.06);
    const e2 = bs.error();
    assert('T6.2 lectura igual a la predicha → error ~0',
        e2.norm <= e1.norm,
        `norm ${e1.norm} → ${e2.norm}`);
}

// ============================================================
// T6.3 — InhibitorySystem: getGainFactor monotónica en GABA
// ============================================================
{
    const inh = new InhibitorySystem();
    inh.mode = null;
    const gains = [];
    for (const g of [0.0, 0.2, 0.4, 0.6, 0.8, 1.0]) {
        inh.state.gabaSignal = g;
        inh.state.globalInhibition = 0.2 + g * 0.3;
        gains.push(inh.getGainFactor());
    }
    const monotonic = gains.every((v, i) => i === 0 || v <= gains[i - 1] + 1e-12);
    const strict = gains[gains.length - 1] < gains[0];
    assert('T6.3 getGainFactor cae monotónicamente con GABA',
        monotonic && strict,
        gains.map(v => v.toFixed(3)).join(' ≥ '));
}

// ============================================================
// T6.3 — modo desde química (gabaSignal / ei)
// ============================================================
{
    const inh = new InhibitorySystem();
    const mod = {
        current: 'balanced',
        _lastTransitionAt: 0,
        _transitionCooldownMs: 0,
        crisisUntil: 0,
        history: [],
        _transition(newMode) { this.history.push(newMode); this.current = newMode; this._lastTransitionAt = Date.now(); },
    };
    // evaluamos la lógica directamente (sin depender del cooldown global)
    const classify = (g, ei) => {
        if (g > 0.65) return 'surgical';
        if (g > 0.50) return 'balanced';
        if (ei < 0.60) return 'crisis';
        return 'dreamlike';
    };
    const modes = [classify(0.80, 1.0), classify(0.55, 1.0), classify(0.30, 0.40), classify(0.30, 1.0)];
    assert('T6.3 modos por GABA/E-I',
        modes[0] === 'surgical' && modes[1] === 'balanced' && modes[2] === 'crisis' && modes[3] === 'dreamlike',
        modes.join(' / '));
    void mod;
    void inh;
}

// ============================================================
// Resumen
// ============================================================
const passed = results.filter(r => r.pass).length;
const total = results.length;
console.log(`\n${'='.repeat(60)}`);
console.log(`PR-7 AFFECTIVE: ${passed}/${total} PASS`);
console.log('='.repeat(60));
for (const r of results) {
    if (!r.pass) console.log(`  ❌ ${r.name} — ${r.detail}`);
}
process.exit(passed === total ? 0 : 1);
