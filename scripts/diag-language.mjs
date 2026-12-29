// scripts/diag-language.mjs
// ¿Se activan de verdad las poblaciones de lenguaje al inyectar?
import { systemCore } from '../src/core/SystemCore.js';
import { NeuralArchitect } from '../src/ai/NeuralArchitect.js';

const arch = new NeuralArchitect();
arch.initialize({});
const sub = arch.substrate;
const lang = arch.language;

const pin = sub.populations.get('language_input');
const phid = sub.populations.get('language_hidden');
const pout = sub.populations.get('language_output');
console.log('pops:', !!pin, !!phid, !!pout);
console.log('input', pin.start, pin.end, 'hidden', phid.start, phid.end, 'output', pout.start, pout.end);

// ¿hay proyecciones entre ellas?
let nInH = 0, nHOut = 0;
for (let k = 0; k < sub.nSynapses; k++) {
    const s = sub.synSrc[k], d = sub.synDst[k];
    if (s >= pin.start && s < pin.end && d >= phid.start && d < phid.end) nInH++;
    if (s >= phid.start && s < phid.end && d >= pout.start && d < pout.end) nHOut++;
}
console.log('sinapsis input→hidden:', nInH, ' hidden→output:', nHOut);

// inyectar un token y ver actividad
const toks = lang._tokenize('el cerebro aprende');
console.log('tokens:', toks);
const idxs = lang.prepare(toks[0], toks[1]);
console.log('proyección:', idxs.length, 'primeros:', idxs.slice(0, 5));

let inSpikes = 0, hidSpikes = 0, outSpikes = 0;
for (let t = 0; t < 15; t++) {
    lang.applyInput(sub, 8);
    sub.step();
    for (const i of sub.spikesCurrent) {
        if (i >= pin.start && i < pin.end) inSpikes++;
        else if (i >= phid.start && i < phid.end) hidSpikes++;
        else if (i >= pout.start && i < pout.end) outSpikes++;
    }
}
console.log(`spikes en 15 ticks: input=${inSpikes} hidden=${hidSpikes} output=${outSpikes}`);
console.log('v de las k activas:', idxs.slice(0, 5).map(i => sub.v[i].toFixed(1)).join(', '));
console.log('v media input:', (() => { let s = 0; for (let i = pin.start; i < pin.end; i++) s += sub.v[i]; return (s / (pin.end - pin.start)).toFixed(1); })());
process.exit(0);
