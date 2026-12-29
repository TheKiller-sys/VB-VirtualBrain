// scripts/neuro-sleep-test.mjs
// Prueba dirigida del cableado SWR (§6). El bench normal no entra en
// sueño, así que aquí se activa _sleepModeActive a mano para verificar
// que los replays se programan, se ejecutan y la consolidación se mide.
//
// Uso: node scripts/neuro-sleep-test.mjs [governs]

const { systemCore } = await import('../src/core/SystemCore.js');
const { NeuralArchitect } = await import('../src/ai/NeuralArchitect.js');

const GOVERNS = Number(process.argv[2] || 12) || 12;

const arch = new NeuralArchitect();
arch.initialize({});
if (arch.clock) arch.clock.maxSubstepsPerGovern = 100;

const sub = arch.substrate;
const es = sub.engramStore;
console.log('[sleep-test] engramStore presente:', !!es);

// fase 1: despierto, capturar engramas
for (let g = 0; g < 4; g++) arch.govern({}, 500);
console.log(`[sleep-test] tras despertar: engrams=${es ? es.engrams.length : 0}`);

// fase 2: activar sueño
sub._sleepModeActive = true;
console.log('[sleep-test] _sleepModeActive = true');

for (let g = 0; g < GOVERNS; g++) arch.govern({}, 500);

// diagnóstico: ¿CA1 sigue a CA3 durante el SWR?
for (const name of ['hippocampus_ca3', 'hippocampus_ca1']) {
    const a = sub.activity?.get?.(name);
    if (a) console.log(`[sleep-test] actividad ${name}: rateEMA=${(a.rateEMA * 1000).toFixed(3)} Hz`);
}

if (es) {
    console.log('[sleep-test] stats:', JSON.stringify(es.snapshot()));
    const e0 = es.engrams[0];
    if (e0) {
        console.log(`[sleep-test] engrama#1 ca3=${e0.ca3.length} ca1=${e0.ca1.length} ` +
            `before=${e0.weightBefore} after=${e0.weightAfter} delta=${e0.delta}`);
    }
    console.log('[sleep-test] recientes:', JSON.stringify(es.recent(5)));
    console.log(`[sleep-test] queue=${es._replayQueue.length} active=${!!es._activeReplay}`);
    const pl = sub.plasticity?.snapshot?.();
    if (pl) console.log('[sleep-test] plasticidad:', JSON.stringify(pl));
    console.log('[sleep-test] ¿algún engrama con replays>0?',
        es.engrams.some(e => e.replays > 0));
    console.log('[sleep-test] ¿delta medido?',
        es.engrams.some(e => e.weightAfter != null));
}
process.exit(0);
