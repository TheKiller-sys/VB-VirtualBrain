// scripts/diag-lang2.mjs — medir conductancia real en language_hidden
import { systemCore } from '../src/core/SystemCore.js';
import { NeuralArchitect } from '../src/ai/NeuralArchitect.js';

const arch = new NeuralArchitect();
arch.initialize({});
const sub = arch.substrate;
const lang = arch.language;
const pin = sub.populations.get('language_input');
const phid = sub.populations.get('language_hidden');

const idxs = lang.prepare('el', 'cerebro');
const sm = sub.synapseModel;

let gHidSum = 0, gHidMax = 0, nTicks = 0;
let hidSpikes = 0, inSpikes = 0;

for (let t = 0; t < 40; t++) {
    lang.applyInput(sub, 8);
    sub.step();
    nTicks++;

    for (const i of sub.spikesCurrent) {
        if (i >= pin.start && i < pin.end) inSpikes++;
        else if (i >= phid.start && i < phid.end) hidSpikes++;
    }

    // conductancia media y máxima en hidden
    let s = 0, mx = 0;
    for (let i = phid.start; i < phid.end; i++) {
        const g = sm.g[0][i] + sm.g[1][i];
        s += g;
        if (g > mx) mx = g;
    }
    gHidSum += s / (phid.end - phid.start);
    gHidMax = Math.max(gHidMax, mx);
    if (t % 10 === 9) {
        console.log(`t=${t + 1} inSpkt=${inSpikes} hidSpkt=${hidSpikes} ` +
            `gHidMean=${(s / (phid.end - phid.start)).toExponential(2)} gMax=${mx.toExponential(2)}`);
    }
}

console.log('\n--- resumen ---');
console.log('input spikes:', inSpikes, ' hidden spikes:', hidSpikes);
console.log('g media (AMPA+NMDA) hidden:', (gHidSum / nTicks).toExponential(3), ' max:', gHidMax.toExponential(3));
console.log('I estimada = g*(0-(-70)):', ((gHidSum / nTicks) * 70).toFixed(3), 'mV/ms  (umbral >4)');

// cuántas sinapsis input→hidden tienen peso alto
let nSynInH = 0, wSum = 0, wMax2 = 0;
for (let k = 0; k < sub.nSynapses; k++) {
    const s = sub.synSrc[k], d = sub.synDst[k];
    if (s >= pin.start && s < pin.end && d >= phid.start && d < phid.end) {
        nSynInH++;
        const w = Math.abs(sub.synWeight[k]);
        wSum += w; if (w > wMax2) wMax2 = w;
    }
}
console.log('sinapsis input→hidden:', nSynInH, 'peso medio:', (wSum / Math.max(1, nSynInH)).toFixed(3), 'max:', wMax2.toFixed(3));
console.log('receptores:', (() => { const c = [0, 0, 0, 0]; for (let k = 0; k < sub.nSynapses; k++) { const s = sub.synSrc[k], d = sub.synDst[k]; if (s >= pin.start && s < pin.end && d >= phid.start && d < phid.end) c[sub.synReceptor[k]]++; } return `AMPA=${c[0]} NMDA=${c[1]} GABAA=${c[2]} GABAB=${c[3]}`; })());
process.exit(0);
