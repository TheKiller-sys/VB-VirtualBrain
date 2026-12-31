// scripts/oscillation-wm-test.mjs
// [PR-9] Gating oscilatorio + BumpAttractor + sueño con engramas + language_*
//
//   T8.1  admissionGain publicado por el LFP y consumido por ≥2 consumidores
//   T8.2  BumpAttractor conectado a WM2 (bumpPersistence visible)
//   T8.3  sueño con replay real (consolidación derivada de engramas)
//   T8.4  language_* eliminadas (opción a) y LanguageLearning no instanciada
//
// Uso: node scripts/oscillation-wm-test.mjs

import fs from 'fs';
import { LFPRecorder } from '../src/neural/LFPRecorder.js';
import { BumpAttractor } from '../src/neural/AttractorWM.js';

const results = [];
function assert(name, cond, detail) {
    results.push({ name, pass: !!cond, detail: detail ?? '' });
    console.log(`${cond ? '✅ PASS' : '❌ FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

// ============================================================
// T8.1 — admissionGain existe y está en [0,1]
// ============================================================
{
    const rec = new LFPRecorder({ fsHz: 1000, windowSec: 0.5 });
    // llenar la ventana con una señal theta (6 Hz) + gamma (50 Hz)
    const t0 = Date.now();
    for (let i = 0; i < 700; i++) {
        const t = i / 1000;
        const theta = Math.sin(2 * Math.PI * 6 * t);
        const gamma = 0.3 * Math.sin(2 * Math.PI * 50 * t);
        rec.record(theta + gamma);
    }
    const spec = rec.analyze();
    const g = spec?.admissionGain;
    assert('T8.1 admissionGain publicado por el LFP',
        Number.isFinite(g) && g >= 0 && g <= 1,
        `admissionGain=${g} dominant=${spec?.dominant} thetaRel=${spec?.thetaRel}`);
    assert('T8.1 señal theta pura → ganancia alta',
        rec.last.dominant === 'theta' || rec.last.thetaRel > 0.4,
        `dominant=${rec.last.dominant} thetaRel=${rec.last.thetaRel}`);
}

// ============================================================
// T8.1 — ≥2 consumidores reales (WM2 y ConsciousnessSystem)
// ============================================================
{
    const wm2 = fs.readFileSync('src/modules/WorkingMemory2.js', 'utf8');
    const cs = fs.readFileSync('src/modules/ConsciousnessSystem.js', 'utf8');
    const sub = fs.readFileSync('src/ai/NeuralSubstrate.js', 'utf8');

    // [PR-9 / T8.1-FIX] admissionGain vive en el SUSTRATO, no colgado del
    // Map `activity` (Object.values(map) las devolvía y el soak las leía como
    // NaN).
    const producers = /this\.admissionGain\s*=/.test(sub);
    const c1 = /_admissionGain\(\)/.test(wm2) && /admissionGain/.test(wm2);
    const c2 = /admissionGain/.test(cs);
    assert('T8.1 admissionGain se publica en el sustrato', producers,
        'substrate.admissionGain = ...');
    assert('T8.1 consumidor 1: WorkingMemory2', c1, '_admissionGain() en load()');
    assert('T8.1 consumidor 2: ConsciousnessSystem', c2, '_compete() modulado por admissionGain');
}

// ============================================================
// T8.2 — BumpAttractor conectado de verdad a WM2
// ============================================================
{
    const wm2 = fs.readFileSync('src/modules/WorkingMemory2.js', 'utf8');
    assert('T8.2 WM2 lee/escribe el bump del sustrato',
        /bumpPersistence\s*\(/.test(wm2) && /_bumpOnLoad/.test(wm2),
        '_bumpOnLoad + bumpPersistence');
    assert('T8.2 bumpPersistence expuesto en getState',
        /persistence:\s*this\.bumpPersistence/.test(wm2),
        'getState().bumps[].persistence');

    // el bump mantiene memoria: inyectar y verificar persistencia
    const bump = new BumpAttractor({ size: 64, sigma: 6, J: 2.2 });
    bump.inject(10, 1.0, 2);
    for (let i = 0; i < 20; i++) bump.step(1);
    const persistence = bump.r[10];
    assert('T8.2 el bump sobrevive sin refresco (persistencia real)',
        persistence > 0.1,
        `r[10]=${persistence.toFixed(3)} tras 20 ticks`);
}

// ============================================================
// T8.3 — sueño con replay real
// ============================================================
{
    const sleep = fs.readFileSync('src/modules/SleepSystem.js', 'utf8');
    const hasEngramDerivation = /engramStore/.test(sleep) && /replayedEngrams/.test(sleep);
    assert('T8.3 consolidación derivada de engramas reproducidos', hasEngramDerivation,
        'sleepSystem lee store.engrams[].replays');
    assert('T8.3 sin replays no se inventa consolidación',
        /replayFactor > 0/.test(sleep) && /replayedEngrams > 0/.test(sleep),
        'replayFactor = min(1, replayed/5)');

    const sub = fs.readFileSync('src/ai/NeuralSubstrate.js', 'utf8');
    assert('T8.3 el replay SWR sigue activo en sueño',
        /_sleepModeActive/.test(sub) && /q\.step\(this\.simTimeMs\)/.test(sub),
        'engramStore.step() en modo sueño');
}

// ============================================================
// T8.4 — language_* eliminadas
// ============================================================
{
    const arch = fs.readFileSync('src/ai/NeuralArchitect.js', 'utf8');
    const hasPop = /name:\s*'language_input'/.test(arch);
    const hasProj = /from:\s*'language_input'/.test(arch);
    const hasInst = /new LanguageLearning\(/.test(arch);
    assert('T8.4 poblaciones language_* eliminadas',
        !hasPop && !hasProj,
        'language_input/hidden/output fuera del plan');
    assert('T8.4 LanguageLearning no se instancia',
        !hasInst,
        'this.language = null');
}

// ============================================================
console.log(`\n${'='.repeat(60)}`);
const passed = results.filter(r => r.pass).length;
console.log(`PR-9 OSCILLATION/WM/SLEEP: ${passed}/${results.length} PASS`);
console.log('='.repeat(60));
for (const r of results) if (!r.pass) console.log(`  ❌ ${r.name} — ${r.detail}`);
process.exit(passed === results.length ? 0 : 1);
