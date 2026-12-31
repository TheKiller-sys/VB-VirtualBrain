// scripts/modulation-test.mjs — [PR-6] Aceptación del encendido de la modulación.
//
// Mide, sobre un boot headless REAL (módulos auto-registrados):
//   P1  getModuleModulation(emotional) NO vacío bajo estímulo (reposo se reporta aparte)
//   P2  _lastFeedbackStats.applied ≥ 4 de 6 (sin 'motivation:no_method' ni
//       'emotional:empty' en skipped) bajo estímulo
//   P3  applyModulation invocado ≥ 1 vez por módulo (contador _modSignStreak)
//   P4  estímulo sostenido 30 s: fear < 0.9 y emotional.miedo < 100 (sin runaway)
//   P5  retirada del estímulo: fear vuelve a ≤ 0.2 del pico en ≤ 15 s
//   P6  A/B: neural.feedback.v2=false NO aplica escala de módulo (delta < 1)
//   P7  sin NaN en kinetics / biochemical / emotional
//
// Uso: node scripts/modulation-test.mjs
import fs from 'node:fs';
import { bootNeural, forceFeedback, systemCore } from './lib/boot-headless.mjs';
import { ADAPTIVE_TUNING } from '../src/config/tuning.js';

const STIM = {
    environment: { peligro: 80, eventos: [{ severidad: 0.9, tipo: 'amenaza' }] },
    emotional: { miedo: 80 },
};

function run() {
    const arch = bootNeural();
    const aff = () => arch.getAffectiveState() || {};

    // ── REPOSO ────────────────────────────────────────────────────────────
    forceFeedback();
    const restStats = { ...(systemCore._lastFeedbackStats || {}) };
    const restMod = {
        emotional: arch.getModuleModulation('emotional', 1.0) || {},
        cognitive: arch.getModuleModulation('cognitive', 1.0) || {},
    };

    // ── ESTÍMULO ──────────────────────────────────────────────────────────
    let peakFear = 0, appliedMax = 0, lastStats = null, sampleMod = {};
    let statsAtMax = null, modV2AtMax = {}, modV1AtMax = {};
    const v2Saved = ADAPTIVE_TUNING.get('neural.feedback.v2') === true;

    // Helper: A/B de la escala de módulo (v2 vs v1) en el estado ACTUAL.
    const abNow = () => {
        ADAPTIVE_TUNING.set('neural.feedback.v2', true, 'modulation-test A/B');
        const a = arch.getModuleModulation('emotional', 1.0) || {};
        ADAPTIVE_TUNING.set('neural.feedback.v2', false, 'modulation-test A/B');
        const b = arch.getModuleModulation('emotional', 1.0) || {};
        ADAPTIVE_TUNING.set('neural.feedback.v2', v2Saved, 'modulation-test restore');
        return { a, b };
    };

    // [PR-6 / T5.2] Mismo criterio que propagation-test: la aferencia se
    // sostiene (input_affective) y se muestrea cada 1 s, no cada 5 s — el
    // rateEMA (α=0.05/tick) se desvanece a lo largo de un govern largo, así
    // que medir al final del bloque de 5 s medía el decaimiento, no la señal.
    for (let s = 0; s < 30; s++) {                // 30 × 1 s = 30 s simulados
        arch._addCurrent('input_affective', 40);
        arch.govern(STIM, 1000);
        lastStats = forceFeedback() || {};
        const applied = lastStats.applied ?? 0;
        const f = aff().fear ?? 0;
        if (f > peakFear) peakFear = f;
        if (applied > appliedMax) {
            // se guarda el muestreo del PICO: es cuando el canal está vivo.
            appliedMax = applied;
            statsAtMax = { ...lastStats };
            const ab = abNow();
            modV2AtMax = ab.a;
            modV1AtMax = ab.b;
        }
        if (s === 0) sampleMod = arch.getModuleModulation('emotional', 1.0) || {};
    }
    const miedoAfterStim = (systemCore.modules.get('emotional')?.state || {}).miedo ?? 0;
    const streak = { ...(systemCore._modSignStreak || {}) };

    // ── RETIRADA ──────────────────────────────────────────────────────────
    let fearAfter = 1;
    let secsToRecover = 999;
    for (let s = 0; s < 15; s++) {                // 15 × 1 s
        arch.govern({}, 1000);
        forceFeedback();
        fearAfter = aff().fear ?? 0;
        if (fearAfter <= Math.max(0.05, peakFear * 0.2)) { secsToRecover = s + 1; break; }
    }

    // ── NaN ───────────────────────────────────────────────────────────────
    const bad = [];
    const ks = systemCore.modules.get('ntKinetics')?.snapshot?.() || {};
    for (const [k, v] of Object.entries(ks.synaptic || {})) if (!Number.isFinite(v)) bad.push('nt.' + k);
    for (const [k, v] of Object.entries(modState('biochemical'))) if (typeof v === 'number' && !Number.isFinite(v)) bad.push('bio.' + k);
    for (const [k, v] of Object.entries(modState('emotional'))) if (typeof v === 'number' && !Number.isFinite(v)) bad.push('emo.' + k);

    // [PR-6 / T5.2] El A/B se toma en el PICO (guardado arriba), no al final:
    // tras la retirada del estímulo el canal está vacío en ambos modos y la
    // comparación daba 0 vs 0.
    const modV2 = modV2AtMax;
    const modV1 = modV1AtMax;

    const maxV1 = Math.max(0, ...Object.values(modV1));
    const maxV2 = Math.max(0, ...Object.values(modV2));

    return {
        restStats, restMod, sampleMod, lastStats, appliedMax, peakFear,
        miedoAfterStim, streak, fearAfter, secsToRecover, bad,
        modV1, modV2, maxV1, maxV2,
        statsAtMax: statsAtMax || lastStats,
    };
}

function modState(name) { return systemCore.modules.get(name)?.state || {}; }

const r = run();

// P2 se evalúa sobre el muestreo del PICO (statsAtMax), no el último: el
// plan pide "applied ≥ 4 de 6" bajo estímulo, y el último muestreo es tras
// el decaimiento.
const appliedOk = r.appliedMax >= 4;
const skippedBad = (r.statsAtMax?.skipped || []).some(s => s === 'motivation:no_method' || s === 'emotional:empty');
const perModule = Object.entries(r.streak).filter(([, v]) => (v.n ?? 0) >= 1).map(([k, v]) => `${k}:${v.n}`);

const rows = [
    ['P1', 'getModuleModulation(emotional) no vacío bajo estímulo', Object.keys(r.sampleMod).length >= 1, JSON.stringify(r.sampleMod)],
    ['P2', `_lastFeedbackStats.applied ≥ 4/6 (max=${r.appliedMax})`, appliedOk && !skippedBad, JSON.stringify(r.lastStats?.skipped || [])],
    ['P3', 'applyModulation invocado por módulo', perModule.length >= 4, perModule.join(' ') || 'ninguno'],
    ['P4', `estímulo 30 s sin runaway (peak fear=${r.peakFear.toFixed(3)}, miedo=${r.miedoAfterStim.toFixed(1)})`, r.peakFear < 0.9 && r.miedoAfterStim < 100, ''],
    ['P5', `retirada: fear vuelve a ≤20 % del pico en ${r.secsToRecover} s`, r.secsToRecover <= 15, `fear final=${r.fearAfter.toFixed(4)}`],
    ['P6', 'A/B v2 escala el módulo (delta v2 > v1)', r.maxV2 > r.maxV1, `v1max=${r.maxV1} v2max=${r.maxV2}`],
    ['P7', 'sin NaN en kinetics/biochemical/emotional', r.bad.length === 0, r.bad.join(',')],
];

let pass = 0;
console.log('═══════════════════════════════════════════════════');
console.log('  MODULATION-TEST — [PR-6]');
console.log('═══════════════════════════════════════════════════');
console.log(`reposo: mod=${JSON.stringify(r.restMod)}  applied=${r.restStats?.applied ?? 0}  aff=${JSON.stringify(r.restStats?.aff)}`);
console.log('');
for (const [id, name, ok, detail] of rows) {
    if (ok) pass++;
    console.log(`${ok ? '✅' : '❌'} ${id} ${name}${detail ? ' — ' + detail : ''}`);
}
console.log(`\n═══ modulation-test: ${pass}/${rows.length} PASS ═══`);

fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync('docs/pr6-modulation.json', JSON.stringify({
    at: new Date().toISOString(),
    pass, total: rows.length,
    rest: { mod: r.restMod, stats: r.restStats },
    stim: { peakFear: r.peakFear, miedo: r.miedoAfterStim, appliedMax: r.appliedMax, skipped: r.lastStats?.skipped },
    streak: r.streak, recoverSecs: r.secsToRecover,
    ab: { maxV1: r.maxV1, maxV2: r.maxV2 },
}, null, 2));
console.log('📄 docs/pr6-modulation.json escrito');
process.exit(pass === rows.length ? 0 : 1);
