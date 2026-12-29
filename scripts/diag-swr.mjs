// scripts/diag-swr.mjs
// Diagnóstico: ¿por qué CA1 no dispara durante el SWR?
// Mide tamaños, sinapsis CA3→CA1, in-degree, y respuesta a sharp wave forzada.

const { systemCore } = await import('../src/core/SystemCore.js');
const { NeuralArchitect } = await import('../src/ai/NeuralArchitect.js');

const arch = new NeuralArchitect();
arch.initialize({});
if (arch.clock) arch.clock.maxSubstepsPerGovern = 100;

const sub = arch.substrate;
const ca3 = sub.populations.get('hippocampus_ca3');
const ca1 = sub.populations.get('hippocampus_ca1');

console.log('CA3:', ca3 ? `${ca3.count} neu [${ca3.start},${ca3.end})` : 'NO EXISTE');
console.log('CA1:', ca1 ? `${ca1.count} neu [${ca1.start},${ca1.end})` : 'NO EXISTE');
if (!ca3 || !ca1) process.exit(0);

let synCa3Ca1 = 0, wSum = 0, wMax = 0;
const dstCount = new Int32Array(ca1.count);
for (const [dst, eff] of sub.synByDst) {
    if (dst < ca1.start || dst >= ca1.end) continue;
    for (let i = 0; i < eff.length; i++) {
        const k = eff[i];
        const src = sub.synSrc[k];
        if (src >= ca3.start && src < ca3.end) {
            synCa3Ca1++;
            const w = Math.abs(sub.synWeight[k]);
            wSum += w; if (w > wMax) wMax = w;
            dstCount[dst - ca1.start]++;
        }
    }
}
let degMax = 0, degSum = 0, degNonZero = 0;
for (let i = 0; i < ca1.count; i++) {
    const d = dstCount[i];
    degSum += d;
    if (d > 0) degNonZero++;
    if (d > degMax) degMax = d;
}
console.log(`\nsinapsis CA3→CA1: ${synCa3Ca1}`);
console.log(`peso medio: ${(wSum / Math.max(1, synCa3Ca1)).toFixed(4)} · max: ${wMax.toFixed(4)}`);
console.log(`in-degree CA1: media=${(degSum / ca1.count).toFixed(1)} max=${degMax} ` +
    `· con ≥1 entrada=${degNonZero}/${ca1.count} (${(100 * degNonZero / ca1.count).toFixed(1)}%)`);

// --- vigilia ---
for (let g = 0; g < 4; g++) arch.govern({}, 500);
const rCa3 = (sub.activity.get('hippocampus_ca3')?.rateEMA || 0) * 1000;
const rCa1 = (sub.activity.get('hippocampus_ca1')?.rateEMA || 0) * 1000;
console.log(`\nvigilia: CA3=${rCa3.toFixed(3)} Hz · CA1=${rCa1.toFixed(3)} Hz`);

// --- sharp wave forzada ---
const N = Math.min(ca3.count, Number(process.argv[2] || 460));
const ticks = 60;
const sc = sub.spikeCount;

const beforeCa3 = Array.from(sc.slice(ca3.start, ca3.start + 50)).reduce((a, b) => a + b, 0);
const beforeCa1 = Array.from(sc.slice(ca1.start, ca1.start + 50)).reduce((a, b) => a + b, 0);

for (let i = 0; i < N; i++) sub.v[ca3.start + i] = 29;

for (let t = 0; t < ticks; t++) sub.step([], null);

const afterCa3 = Array.from(sc.slice(ca3.start, ca3.start + 50)).reduce((a, b) => a + b, 0);
const afterCa1 = Array.from(sc.slice(ca1.start, ca1.start + 50)).reduce((a, b) => a + b, 0);

console.log(`\nsharp wave forzada (${N} CA3 a v=29, ${ticks} ms):`);
console.log(`  spikes CA3 (50 neu) = ${afterCa3 - beforeCa3}`);
console.log(`  spikes CA1 (50 neu) = ${afterCa1 - beforeCa1}`);
console.log(`  in-degree medio × peso medio = ${(degSum / ca1.count * (wSum / Math.max(1, synCa3Ca1))).toFixed(3)}`);

// estado de CA1
const ca1i = ca1.start;
console.log(`\nCA1[0]: v=${sub.v[ca1i].toFixed(2)} u=${sub.u[ca1i].toFixed(2)} ` +
    `ipBias=${sub._ipBias ? sub._ipBias[ca1i].toFixed(3) : 'n/a'} ` +
    `threshold=${sub._thr ? sub._thr[ca1i] : 'n/a'}`);
console.log(`CA3[0]: v=${sub.v[ca3.start].toFixed(2)} u=${sub.u[ca3.start].toFixed(2)} ` +
    `ipBias=${sub._ipBias ? sub._ipBias[ca3.start].toFixed(3) : 'n/a'}`);

process.exit(0);
