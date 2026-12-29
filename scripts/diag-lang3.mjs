// scripts/diag-lang3.mjs — ¿es discriminativo el vector de features?
import { systemCore } from '../src/core/SystemCore.js';
import { NeuralArchitect } from '../src/ai/NeuralArchitect.js';

const arch = new NeuralArchitect();
arch.initialize({});
const sub = arch.substrate;
const lang = arch.language;

const tokens = ['el', 'cerebro', 'aprende', 'neurona', 'sueño'];

function collect(tok, ticks = 24) {
    lang.prepare(tok, tok);
    const v = sub.v, sm = sub.synapseModel;
    const phid = sub.populations.get('language_hidden');
    const pout = sub.populations.get('language_output');

    // reset contadores
    lang._resetOutput(sub);

    const spkW = new Float32Array(lang.featureCount);
    for (let t = 0; t < ticks; t++) {
        lang.applyInput(sub, 8);
        sub.step();
        for (const si of sub.spikesCurrent) {
            if (si >= pout.start && si < pout.end) spkW[si - pout.start]++;
            else if (si >= phid.start && si < phid.end) spkW[lang.outputCount + (si - phid.start)]++;
        }
    }
    const sum = spkW.reduce((a, b) => a + b, 0);
    let nz = 0;
    for (let i = 0; i < spkW.length; i++) if (spkW[i] > 0) nz++;
    return { w: spkW, sum, nz };
}

const feats = {};
for (const t of tokens) {
    lang._ensureToken(t);
    feats[t] = collect(t);
    console.log(`token "${t}" → sum=${feats[t].sum} activas=${feats[t].nz}`);
}

function cos(a, b) {
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    return dot / Math.sqrt(na * nb || 1);
}

console.log('\nSimilitud coseno entre vectores de features:');
for (let i = 0; i < tokens.length; i++) {
    for (let j = i + 1; j < tokens.length; j++) {
        console.log(`  ${tokens[i]} vs ${tokens[j]}: ${cos(feats[tokens[i]].w, feats[tokens[j]].w).toFixed(3)}`);
    }
}
console.log('\n(1.000 = idénticos → no discriminativo; <0.9 = hay señal)');
process.exit(0);
