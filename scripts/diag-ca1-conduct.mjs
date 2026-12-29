// scripts/diag-ca1-conduct.mjs
// Mide la CONDUCTANCIA por receptor en CA1 durante una sharp wave forzada.
// Objetivo: saber si CA1 no dispara por falta de AMPA o por exceso de GABA.

const { systemCore } = await import('../src/core/SystemCore.js');
const { NeuralArchitect } = await import('../src/ai/NeuralArchitect.js');

const arch = new NeuralArchitect();
arch.initialize({});
if (arch.clock) arch.clock.maxSubstepsPerGovern = 100;
const sub = arch.substrate;
const sm = sub.synapseModel;
const ca3 = sub.populations.get('hippocampus_ca3');
const ca1 = sub.populations.get('hippocampus_ca1');

// Calentamiento
for (let g = 0; g < 2; g++) arch.govern({}, 500);

// ¿Qué poblaciones proyectan a CA1 y con qué receptor?
const bySrc = new Map();
for (const [dst, eff] of sub.synByDst) {
    if (dst < ca1.start || dst >= ca1.end) continue;
    for (let i = 0; i < eff.length; i++) {
        const k = eff[i];
        const src = sub.synSrc[k];
        let popName = '?';
        for (const [nm, p] of sub.populations) {
            if (src >= p.start && src < p.end) { popName = nm; break; }
        }
        const rec = sub.synReceptor ? sub.synReceptor[k] : -1;
        const key = `${popName} -> CA1 (rec ${rec})`;
        bySrc.set(key, (bySrc.get(key) || 0) + 1);
    }
}
console.log('=== PROYECCIONES A CA1 ===');
const rows = [...bySrc.entries()].sort((a, b) => b[1] - a[1]);
for (const [k, v] of rows.slice(0, 12)) console.log(`  ${String(v).padStart(8)}  ${k}`);

// Sharp wave forzada, midiendo conductancia en CA1
const N = Math.min(ca3.count, 460);
for (let i = 0; i < N; i++) sub.v[ca3.start + i] = 29;

let peak = { a: 0, n: 0, ga: 0, gb: 0, I: 0, v: 0, t: 0 };
const gA = sm.g[0], gN = sm.g[1], gGa = sm.g[2], gGb = sm.g[3];
const I = sm.I;

for (let t = 0; t < 60; t++) {
    sub.step([], null);
    let a = 0, nn = 0, ga = 0, gb = 0, ii = 0, vv = 0;
    for (let i = ca1.start; i < ca1.end; i++) {
        a += gA[i]; nn += gN[i]; ga += gGa[i]; gb += gGb[i];
        ii += I[i]; vv += sub.v[i];
    }
    const c = ca1.count;
    if (a / c > peak.a) {
        peak = { a: a / c, n: nn / c, ga: ga / c, gb: gb / c, I: ii / c, v: vv / c, t };
    }
}

console.log(`\n=== CA1 EN EL PICO (t=${peak.t} ms tras sharp wave) ===`);
console.log(`  g_AMPA   = ${peak.a.toExponential(3)}`);
console.log(`  g_NMDA   = ${peak.n.toExponential(3)}`);
console.log(`  g_GABA_A = ${peak.ga.toExponential(3)}`);
console.log(`  g_GABA_B = ${peak.gb.toExponential(3)}`);
console.log(`  I media  = ${peak.I.toExponential(3)}`);
console.log(`  v media  = ${peak.v.toFixed(2)} mV`);

// Cuánto AMPA haría falta para cruzar el umbral
console.log(`\n  AMPA/(AMPA+NMDA) = ${(peak.a / Math.max(1e-30, peak.a + peak.n)).toFixed(3)}`);
console.log(`  GABA/(total)     = ${((peak.ga + peak.gb) / Math.max(1e-30, peak.a + peak.n + peak.ga + peak.gb)).toFixed(3)}`);

// estado de integración
console.log(`\n  sub.tonicInhibition = ${sub.tonicInhibition ?? sub._tonicInhibition ?? 'n/a'}`);
console.log(`  Izhikevich: umbral de disparo del sustrato = ${sub._spikeThreshold ?? '30 (default)'}`);
process.exit(0);
