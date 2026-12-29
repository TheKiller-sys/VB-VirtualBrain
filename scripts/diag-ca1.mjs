// scripts/diag-ca1.mjs
// ¿Está CA1 silenciada o no recibe las entregas?

const { systemCore } = await import('../src/core/SystemCore.js');
const { NeuralArchitect } = await import('../src/ai/NeuralArchitect.js');

const arch = new NeuralArchitect();
arch.initialize({});
if (arch.clock) arch.clock.maxSubstepsPerGovern = 100;
const sub = arch.substrate;

const ca3 = sub.populations.get('hippocampus_ca3');
const ca1 = sub.populations.get('hippocampus_ca1');

// 1. alive / silenced
const alive = sub.alive || sub._alive;
if (alive) {
    let a1 = 0, a3 = 0;
    for (let i = ca1.start; i < ca1.end; i++) if (alive[i]) a1++;
    for (let i = ca3.start; i < ca3.end; i++) if (alive[i]) a3++;
    console.log(`alive: CA3=${a3}/${ca3.count} · CA1=${a1}/${ca1.count}`);
} else {
    console.log('no hay array alive en substrate');
}
console.log('silencedNeurons:', sub.silencedNeurons ?? 'n/a');
console.log('sleepMode:', sub._sleepModeActive);

// 2. ¿existen sinapsis CA3→CA1 con delay y receptor?
let n = 0, delaySum = 0, recSet = new Set(), synCount = 0;
for (const [dst, eff] of sub.synByDst) {
    if (dst < ca1.start || dst >= ca1.end) continue;
    for (let i = 0; i < eff.length; i++) {
        const k = eff[i];
        const src = sub.synSrc[k];
        if (src >= ca3.start && src < ca3.end) {
            synCount++;
            if (sub.synDelay) delaySum += sub.synDelay[k];
            if (sub.synReceptor) recSet.add(sub.synReceptor[k]);
            if (n < 3) {
                console.log(`  muestra k=${k} src=${src} dst=${dst} w=${sub.synWeight[k]} ` +
                    `delay=${sub.synDelay ? sub.synDelay[k] : '?'} ` +
                    `rec=${sub.synReceptor ? sub.synReceptor[k] : '?'} ` +
                    `isInhib=${sub.synIsInhib ? sub.synIsInhib[k] : '?'}`);
                n++;
            }
        }
    }
}
console.log(`CA3→CA1: ${synCount} sinapsis · delay medio=${(delaySum / Math.max(1, synCount)).toFixed(2)} ` +
    `· receptores=${[...recSet].join(',')}`);

// 3. entregas reales: forzar sharp wave y mirar conductancia en CA1
const sm = sub.synapseModel;
console.log('\nsynapseModel arrays:', Object.keys(sm).filter(k => Array.isArray(sm[k]) || (sm[k] && sm[k].BYTES_PER_ELEMENT)).join(', '));

const NUM = Number(process.argv[2] || 1);
const before = sm.deliveries;
const beforeRec = [...(sm.deliveriesByReceptor || [])];

for (let i = 0; i < 460; i++) sub.v[ca3.start + i] = 29;
const vBefore = sub.v[ca1.start];
let vm1 = -999, vm1sum = 0;
for (let t = 0; t < 60; t++) {
    sub.step([], null);
    const vv = sub.v[ca1.start];
    if (vv > vm1) vm1 = vv;
    vm1sum += vv;
}
console.log(`\ntras sharp wave forzada (460 CA3):`);
console.log(`  entregas nuevas: ${sm.deliveries - before}`);
console.log(`  por receptor antes: ${beforeRec.join(',')}`);
console.log(`  por receptor ahora: ${(sm.deliveriesByReceptor || []).join(',')}`);
console.log(`  CA1[0] v: antes=${vBefore.toFixed(2)} → max=${vm1.toFixed(2)} media=${(vm1sum / 60).toFixed(2)}`);
console.log(`  gAmpa CA1[0] = ${sm.gAmpa ? sm.gAmpa[ca1.start] : 'n/a'}`);
if (sm.gAmpa) {
    let s = 0, mx = 0;
    for (let i = ca1.start; i < ca1.end; i++) { s += sm.gAmpa[i]; if (sm.gAmpa[i] > mx) mx = sm.gAmpa[i]; }
    console.log(`  gAmpa CA1: media=${(s / ca1.count).toFixed(6)} max=${mx.toFixed(6)}`);
}

process.exit(0);
