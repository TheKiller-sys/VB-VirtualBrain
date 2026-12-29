// scripts/test-language.mjs
// Verifica que el circuito de lenguaje aprende: accuracy del
// decodificador antes y después del entrenamiento.
import { systemCore } from '../src/core/SystemCore.js';
import { NeuralArchitect } from '../src/ai/NeuralArchitect.js';

const arch = new NeuralArchitect();
console.log('[lang] inicializando…');
arch.initialize({});
const sub = arch.substrate;

if (!arch.language) {
    console.error('❌ arch.language es null');
    process.exit(1);
}
const lang = arch.language;
console.log(`[lang] input=${lang.inputCount} output=${lang.outputCount} vocab=${lang.vocab.size}`);
console.log(`[lang] proyecto tokens: ${lang.projections.size}`);

// [CALIBRADO] hidden necesita ~20 ticks para disparar (medido con
// diag-lang2). Usamos 24 ticks por ejemplo.
const TICKS = 24;

// ---- baseline: accuracy antes de entrenar ----
let correct0 = 0, total0 = 0;
for (const s of ['el cerebro aprende', 'la neurona dispara', 'el sueño consolida']) {
    const toks = lang._tokenize(s);
    for (let i = 0; i < toks.length - 1; i++) {
        lang.prepare(toks[i], toks[i + 1]);
        for (let t = 0; t < TICKS; t++) { lang.applyInput(sub, 8); sub.step(); }
        lang.readOutput(sub);
        const p = lang.predict();
        if (p.id === lang._pendingTarget) correct0++;
        total0++;
        lang._pendingTarget = null;
        lang._resetOutput(sub);
    }
}
console.log(`[lang] baseline accuracy = ${(correct0 / Math.max(1, total0) * 100).toFixed(1)}% (${correct0}/${total0})`);

// ---- entrenamiento ----
console.log('[lang] entrenando…');
const t0 = Date.now();
const res = await lang.trainOnCorpus(sub, 6, TICKS);
console.log(`[lang] entrenamiento en ${Date.now() - t0} ms`);
console.log(`[lang] pairs=${res.pairs} correct=${res.correct} accuracy=${(res.accuracy * 100).toFixed(1)}%`);
console.log(`[lang] vocab=${res.vocabSize} loss=${res.lastLoss.toFixed(4)}`);

// ---- test post-entrenamiento ----
let correct1 = 0, total1 = 0;
for (const s of ['el cerebro aprende', 'la neurona dispara', 'el sueño consolida']) {
    const toks = lang._tokenize(s);
    for (let i = 0; i < toks.length - 1; i++) {
        lang.prepare(toks[i], toks[i + 1]);
        for (let t = 0; t < TICKS; t++) { lang.applyInput(sub, 8); sub.step(); }
        lang.readOutput(sub);
        const p = lang.predict();
        if (p.id === lang._pendingTarget) correct1++;
        total1++;
        lang._pendingTarget = null;
        lang._resetOutput(sub);
    }
}
console.log(`[lang] accuracy POST = ${(correct1 / Math.max(1, total1) * 100).toFixed(1)}% (${correct1}/${total1})`);
console.log('[lang] chance (1/vocab) = ' + (100 / Math.max(1, lang.vocab.size)).toFixed(1) + '%');
console.log('[lang] stats:', JSON.stringify(lang.snapshot()));
process.exit(0);
