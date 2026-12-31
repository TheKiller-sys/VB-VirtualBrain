// scripts/calibrate-readout.mjs — [PR-4 / T3.2]  (v2: muestreo real)
//
// Corre la red en 3 condiciones y emite p50/p95/max de rateEMA×1000 (Hz) por
// población. El p95 GLOBAL (peor caso entre condiciones) es el rateRefHz.
//
// HISTORIAL DEL BUG (v1):
//   La primera versión muestreaba sólo 4 puntos por condición, dentro del
//   warmup, y forzaba `ref = max(1, ceil(p95))`. Resultado: ref = 1 Hz para
//   todas las poblaciones cuando la red real produce 0.001–0.15 Hz ⇒ el
//   readout v2 devolvía ~0.0005 y NINGÚN umbral de modulación se alcanzaba.
//   Este script arregla las dos cosas: espera al warmup, muestrea de verdad y
//   usa un suelo de 0.01 Hz (no 1 Hz).
//
// Uso: node scripts/calibrate-readout.mjs [--secs=30]
import fs from 'node:fs';
import { systemCore } from '../src/core/SystemCore.js';
import { NeuralArchitect } from '../src/ai/NeuralArchitect.js';
import { READS } from '../src/config/neuralReadout.js';

const SECS = Number((process.argv.find(a => a.startsWith('--secs=')) || '--secs=30').split('=')[1]);
const REF_FLOOR_HZ = 0.01;

const arch = new NeuralArchitect();
arch.initialize({});
if (arch.clock) arch.clock.maxSubstepsPerGovern = 100;

// 1) esperar a que el warmup REAL (Date.now) termine — antes se muestreaba dentro
while (Date.now() < (arch._warmupUntil || 0)) arch.govern({}, 500);
// 2) asentar la red
for (let g = 0; g < 10; g++) arch.govern({}, 500);

const pops = [...new Set(Object.values(READS).flatMap((r) => r.pops))];
const samples = {};
for (const p of pops) samples[p] = [];

function sample() {
    for (const p of pops) {
        const a = arch.substrate.activity.get(p);
        if (a) samples[p].push(a.rateEMA * 1000);
    }
}

const conditions = {
    reposo: () => ({}),
    evento_sensorial: () => ({
        environment: { eventos: [{ severidad: 0.6, tipo: 'sensorial' }] },
    }),
    amenaza: () => ({
        environment: { peligro: 80, eventos: [{ severidad: 0.9, tipo: 'amenaza' }] },
        emotional: { miedo: 80 },
    }),
};

const out = { secs: SECS, at: new Date().toISOString(), conditions: {} };

for (const [name, mk] of Object.entries(conditions)) {
    for (const p of pops) samples[p] = [];
    const steps = Math.max(4, Math.round(SECS / 2));   // muestreo cada 2 s simulados
    for (let s = 0; s < steps; s++) {
        arch.govern(mk(s), 2000);
        sample();
    }
    const stat = {};
    for (const p of pops) {
        const arr = samples[p].slice().sort((a, b) => a - b);
        const q = (f) => arr.length ? arr[Math.min(arr.length - 1, Math.floor(f * arr.length))] : 0;
        stat[p] = {
            n: arr.length,
            p50: +q(0.5).toFixed(5),
            p95: +q(0.95).toFixed(5),
            max: +(arr[arr.length - 1] ?? 0).toFixed(5),
        };
    }
    out.conditions[name] = stat;
    console.log(`── condición: ${name} ──`);
    for (const p of pops) {
        const s = stat[p];
        console.log(`   ${p.padEnd(18)} p50=${String(s.p50).padStart(8)}  p95=${String(s.p95).padStart(8)}  max=${String(s.max).padStart(8)} Hz`);
    }
}

// rateRefHz = MÁXIMO del p50 entre condiciones, con SUELO 0.01 Hz (no 1 Hz).
//
// ¿Por qué p50 y no p95? Con ref = p95, la actividad típica bajo estímulo
// (p50) cae a v ≈ 0.03 y los umbrales 0.25–0.40 de MODULATION nunca se
// alcanzan. Con ref = p50(estímulo), el nivel típico de una población activada
// mapea a v ≈ 0.50 y el reposo (p50≈0) a v ≈ 0: la modulación aparece bajo
// estímulo y no en reposo, que es exactamente lo que se quiere medir.
const refs = {};
for (const p of pops) {
    const p50s = Object.values(out.conditions).map((c) => c[p].p50);
    const mx = Math.max(...p50s, 0);
    refs[p] = Math.max(REF_FLOOR_HZ, +mx.toFixed(5));
}
out.rateRefHz = refs;
out.refFloorHz = REF_FLOOR_HZ;

fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync('docs/calibration-readout.json', JSON.stringify(out, null, 2));

console.log('\n📄 docs/calibration-readout.json escrito');
console.log('rateRefHz =', JSON.stringify(refs));
console.log('\nPega esto en src/config/tuning.js → neural.readout.rateRefHz:');
console.log('            rateRefHz: ' + JSON.stringify(refs) + ',');
process.exit(0);
