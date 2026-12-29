// scripts/diag-ipbias.mjs — ¿por qué CA1 no dispara?
const { systemCore } = await import('../src/core/SystemCore.js');
const { NeuralArchitect } = await import('../src/ai/NeuralArchitect.js');

const arch = new NeuralArchitect();
arch.initialize({});
if (arch.clock) arch.clock.maxSubstepsPerGovern = 100;
const sub = arch.substrate;
for (let g = 0; g < 4; g++) arch.govern({}, 500);

const ca3 = sub.populations.get('hippocampus_ca3');
const ca1 = sub.populations.get('hippocampus_ca1');

console.log('_ipTargetHz =', sub._ipTargetHz, '· _ipEta =', sub._ipEta,
    '· _ipMax =', sub._ipMax, '· _ipMin =', sub._ipMin,
    '· updates =', sub._ipUpdates);

const mean = (arr, p) => {
    let s = 0;
    for (let i = p.start; i < p.end; i++) s += arr[i];
    return s / p.count;
};
console.log('ipBias CA3 =', mean(sub.ipBias, ca3).toFixed(3));
console.log('ipBias CA1 =', mean(sub.ipBias, ca1).toFixed(3));
console.log('_metabolicBoost =', sub._metabolicBoost);

// Izhikevich: punto de equilibrio con I=0
const uCA1 = mean(sub.u, ca1);
console.log('u media CA1 =', uCA1.toFixed(3));
let vEq = -70;
for (let k = 0; k < 200; k++) {
    const dV = 0.04 * vEq * vEq + 5 * vEq + 140 - uCA1;
    vEq += dV * 0.05;
}
console.log('v equilibrio CA1 (I=0) ≈', vEq.toFixed(2));

// con el I_syn medido en el pico (1.707) e ipBias real
const ip = mean(sub.ipBias, ca1);
let v = vEq;
for (let t = 0; t < 60; t++) {
    const dV = 0.04 * v * v + 5 * v + 140 - uCA1 + 1.707 + ip;
    v += dV;
    if (v >= 30) { console.log(`  → dispara en t=${t} ms con I=1.707`); break; }
}
if (v < 30) console.log('  → NO dispara en 60 ms con I=1.707 e ipBias real; v final =', v.toFixed(2));

// ¿cuánta I haría falta?
for (const I of [2, 3, 4, 6, 8, 12, 20]) {
    let vv = vEq, ok = -1;
    for (let t = 0; t < 60; t++) {
        const dV = 0.04 * vv * vv + 5 * vv + 140 - uCA1 + I + ip;
        vv += dV;
        if (vv >= 30) { ok = t; break; }
    }
    console.log(`  I=${String(I).padStart(2)} → ${ok >= 0 ? 'dispara en ' + ok + ' ms' : 'no dispara (v=' + vv.toFixed(1) + ')'}`);
}
process.exit(0);
