// scripts/diag-swr2.mjs — ¿dispara CA1 durante el SWR?
const { systemCore } = await import('../src/core/SystemCore.js');
const { NeuralArchitect } = await import('../src/ai/NeuralArchitect.js');

const arch = new NeuralArchitect();
arch.initialize({});
if (arch.clock) arch.clock.maxSubstepsPerGovern = 100;
const sub = arch.substrate;
const ca3 = sub.populations.get('hippocampus_ca3');
const ca1 = sub.populations.get('hippocampus_ca1');
const sc = sub.spikeCount;

// fase 1: despierto (captura engramas)
for (let g = 0; g < 4; g++) arch.govern({}, 500);
const es = sub.engramStore;
console.log('engrams:', es.engrams.length);

// fase 2: sueño
sub._sleepModeActive = true;

let prevCa1 = 0, prevCa3 = 0;
const dumpCount = (p) => { let s = 0; for (let i = p.start; i < p.end; i++) s += sc[i]; return s; };
prevCa1 = dumpCount(ca1); prevCa3 = dumpCount(ca3);

let totalCa1 = 0, totalCa3 = 0;
const perGovern = [];
for (let g = 0; g < 12; g++) {
    const c1a = dumpCount(ca1), c3a = dumpCount(ca3);
    arch.govern({}, 500);
    const c1b = dumpCount(ca1), c3b = dumpCount(ca3);
    const d1 = c1b - c1a, d3 = c3b - c3a;
    totalCa1 += d1; totalCa3 += d3;
    perGovern.push(`g${g}: CA3+${d3} CA1+${d1}`);
}
console.log(perGovern.join('  |  '));
console.log(`\nTOTAL sueño: CA3=${totalCa3} CA1=${totalCa1}`);

// ¿cuánto se disparó CA1 por neurona?
console.log(`CA1 spikes/neurona = ${(totalCa1 / ca1.count).toFixed(3)}`);

console.log('stats:', JSON.stringify(es.snapshot()));
const e0 = es.engrams[0];
console.log(`engrama#1 ca3=${e0.ca3.length} ca1=${e0.ca1.length} before=${e0.weightBefore} after=${e0.weightAfter} delta=${e0.delta} replays=${e0.replays}`);

// ¿cuántas sinapsis CA3→CA1 cambiaron de peso?
let changed = 0, sumDelta = 0;
const ca3Set = new Set(e0.ca3);
const wBefore = e0._wBefore || null;
console.log('swrPending restante:', sub._swrPending.length);
console.log('burstCount:', sub._swrBurstCount, 'burstMs:', sub._swrBurstMs);

// medir peso actual otra vez
const w = es.measureWeight(sub, e0);
console.log('peso actual medido =', w, ' (before =', e0.weightBefore, ')');
process.exit(0);
