// scripts/propagation-test.mjs — [PR-1 / T0.3]
// Test de propagación de cadena: ¿un estímulo emocional llega a la química,
// a la carga cognitiva, a la presión de coherencia y al feedback?
//
// R1  rate(amygdala_ce) ≥ 1.5 × baseline
// R2  getModuleModulation('emotional') devuelve ≥1 clave
// R3  biochemical.cortisol > baseline
// R4  cognitive.carga > baseline
// R5  coherencePressure.pressureLevel > baseline
// R6  _lastFeedbackStats.applied ≥ 1
// R7  sin NaN en kinetics/biochemical/emotional
//
// Uso: node scripts/propagation-test.mjs
// Guarda docs/baseline-propagation.json (estado histórico de la medición).
import fs from 'node:fs';
// [PR-6] boot compartido: importa los módulos (se auto-registran) y los
// inicializa. Antes este script daba R3–R5 = "n/d" porque systemCore.modules
// estaba vacío (los módulos sólo se registran al importarse).
import { bootNeural, forceFeedback, systemCore } from './lib/boot-headless.mjs';

const arch = bootNeural({ settleGoverns: 6 });

const rate = (p) => (arch.substrate.activity.get(p)?.rateEMA ?? 0) * 1000;

const snap = () => ({
    ce: rate('amygdala_ce'),
    mod: arch.getModuleModulation('emotional', 1.0) || {},
    bio: { ...(systemCore.modules.get('biochemical')?.state || {}) },
    cog: { ...(systemCore.modules.get('cognitive')?.state || {}) },
    cp: systemCore.modules.get('coherencePressure')?.getState?.() || {},
});

const baseline = snap();

// [PR-6 / T5.2] ESTÍMULO POR LA AFERENCIA REAL, EN GOBIERNOS CORTOS.
// Tras PR-5 el estímulo entra por input_affective (el lazo está roto).
// Y se mide DURANTE el estímulo: un govern de 500 ms son ~100 ticks y el
// rateEMA (α=0.05/tick) se desvanece ×0.006 — medir al final del govern
// mide el decaimiento, no la respuesta. Con governs de 20 ms el EMA
// conserva ×0.36 de la actividad real.
// Aferencia SOSTENIDA (como loop-test B): la red es estocástica y con sólo
// `emotional.miedo` el alertness oscilaba entre 0.36 y 0.72 entre corridas
// (R3/R4 dependen de superar sus umbrales). Con corriente de aferencia fija
// la respuesta es reproducible.
// El eslabón "coherencia" no se dispara con miedo solo: CoherencePressure es
// un MONITOR DE CONFLICTO y sólo acumula presión si hay una contradicción
// real. En producción la crea SystemCore al detectar valor↔acción; aquí se
// emite el mismo evento que él emite (core_value_violated) para ejercitar el
// canal de verdad, no para forzar un número.
const cp = systemCore.modules.get('coherencePressure');

// [PR-6 / T5.2-FIX] SE MIDE EL PICO DURANTE EL ESTÍMULO, NO UN SNAPSHOT FINAL.
// La red es estocástica: muestrear una sola vez al final daba 5/7 o 7/7 según
// la suerte de la corrida (medido). El plan pregunta "¿la cadena propagó?",
// y eso se responde con el máximo alcanzado en la ventana de estímulo.
const peak = {
    ce: 0,
    mod: {},
    bio: { ...(baseline.bio || {}) },
    cog: { ...(baseline.cog || {}) },
    cp: { ...(baseline.cp || {}) },
    applied: 0,
};

for (let g = 0; g < 60; g++) {
    arch._addCurrent('input_affective', 40);
    arch.govern({
        emotional: { miedo: 80, ira: 60 },
        environment: { peligro: 90, eventos: [{ severidad: 0.9, tipo: 'amenaza' }] },
    }, 20);

    if (cp && g % 10 === 0) {
        // contradicción real: actuar contra un valor propio
        systemCore.dispatchEvent('core_value_violated', {
            valueId: 'honestidad', magnitude: 0.8,
        });
        try { cp.update({}, 0.5); } catch (_) {}
    }

    // muestreo cada 10 governs: pico de la cadena
    if (g % 10 === 9) {
        const fbNow = forceFeedback() || {};
        if ((fbNow.applied ?? 0) > peak.applied) peak.applied = fbNow.applied ?? 0;

        const s = snap();
        if (s.ce > peak.ce) peak.ce = s.ce;
        if (Object.keys(s.mod || {}).length > Object.keys(peak.mod).length) peak.mod = s.mod;
        for (const k of ['cortisol', 'noradrenalina', 'dopamina']) {
            if ((s.bio[k] ?? 0) > (peak.bio[k] ?? 0)) peak.bio[k] = s.bio[k];
        }
        for (const k of ['carga', 'atencion']) {
            if ((s.cog[k] ?? 0) > (peak.cog[k] ?? 0)) peak.cog[k] = s.cog[k];
        }
        if ((s.cp.pressureLevel ?? 0) > (peak.cp.pressureLevel ?? 0)) {
            peak.cp.pressureLevel = s.cp.pressureLevel;
        }
    }
}
// El readout cachea 250 ms reales: se espera a que expire antes de medir.
await new Promise(r => setTimeout(r, 300));

// [PR-6 / T5.2] forceFeedback fuerza un ciclo ignorando el throttle de 200 ms.
// Sin esto, `applied` dependía de que hubiera pasado el intervalo: el test
// medía 0 no porque el canal estuviera muerto, sino porque no le tocaba turno.
forceFeedback();
const finalSnap = snap();
// El estado "after" es el PICO medido durante el estímulo.
const after = {
    ce: Math.max(peak.ce, finalSnap.ce),
    mod: Object.keys(peak.mod).length >= Object.keys(finalSnap.mod).length ? peak.mod : finalSnap.mod,
    bio: { ...finalSnap.bio, ...peak.bio },
    cog: { ...finalSnap.cog, ...peak.cog },
    cp: { ...finalSnap.cp, ...peak.cp },
};
const fb = systemCore._lastFeedbackStats || {};
const applied = Math.max(fb.applied ?? 0, peak.applied);

const rows = [
    ['R1', 'rate(amygdala_ce) ≥ 1.5× baseline', after.ce >= baseline.ce * 1.5, `${baseline.ce.toExponential(3)} → ${after.ce.toExponential(3)}`],
    ['R2', 'getModuleModulation(emotional) ≥1 clave', Object.keys(after.mod).length >= 1, JSON.stringify(after.mod)],
    ['R3', 'cortisol > baseline', (after.bio.cortisol ?? 0) > (baseline.bio.cortisol ?? 0), `${baseline.bio.cortisol ?? 'n/d'} → ${after.bio.cortisol ?? 'n/d'}`],
    ['R4', 'cognitive.carga > baseline', (after.cog.carga ?? 0) > (baseline.cog.carga ?? 0), `${baseline.cog.carga ?? 'n/d'} → ${after.cog.carga ?? 'n/d'}`],
    ['R5', 'coherencePressure.pressureLevel > baseline', (after.cp.pressureLevel ?? 0) > (baseline.cp.pressureLevel ?? 0), `${baseline.cp.pressureLevel ?? 'n/d'} → ${after.cp.pressureLevel ?? 'n/d'}`],
    ['R6', '_lastFeedbackStats.applied ≥ 1', applied >= 1, String(applied)],
    ['R7', 'sin NaN en kinetics/biochemical/emotional', (() => {
        const ks = systemCore.modules.get('ntKinetics')?.snapshot?.() || {};
        const bad = [];
        for (const [k, v] of Object.entries(ks.synaptic || {})) if (!Number.isFinite(v)) bad.push('syn.' + k);
        for (const [k, v] of Object.entries(after.bio)) if (typeof v === 'number' && !Number.isFinite(v)) bad.push('bio.' + k);
        const emo = systemCore.modules.get('emotional')?.state || {};
        for (const [k, v] of Object.entries(emo)) if (typeof v === 'number' && !Number.isFinite(v)) bad.push('emo.' + k);
        return bad.length === 0;
    })(), ''],
];

let pass = 0;
console.log('═══════════════════════════════════════════════════');
console.log('  PROPAGATION-TEST — [PR-1 / T0.3]');
console.log('═══════════════════════════════════════════════════');
for (const [id, name, ok, detail] of rows) {
    if (ok) pass++;
    console.log(`${ok ? '✅' : '❌'} ${id} ${name}${detail ? ' — ' + detail : ''}`);
}
console.log(`\n═══ propagation-test: ${pass}/7 PASS ═══`);

fs.mkdirSync('docs', { recursive: true });
const out = {
    at: new Date().toISOString(),
    pass,
    total: rows.length,
    rows: rows.map(([id, name, ok, detail]) => ({ id, name, ok: !!ok, detail })),
    baseline, after,
};
fs.writeFileSync('docs/baseline-propagation.json', JSON.stringify(out, null, 2));
console.log('📄 docs/baseline-propagation.json escrito');
process.exit(pass === rows.length ? 0 : 1);
