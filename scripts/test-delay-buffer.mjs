// scripts/test-delay-buffer.mjs
// Verifica si la propagación sináptica sobrevive más allá de MAX_DELAY_SLOTS ticks.
import { NeuralSubstrate } from '../src/ai/NeuralSubstrate.js';

const sub = new NeuralSubstrate({ maxNeurons: 200, maxSynapses: 5000, dt: 1.0, seed: 42 });
sub.createPopulation('pre', 20, 'RS');
sub.createPopulation('post', 20, 'RS');

// sinapsis 0→20..39 con peso alto para forzar disparo
let n = 0;
for (let s = 0; s < 20; s++) {
    for (let d = 20; d < 40; d += 2) {
        if (sub.createSynapse(s, d, 1.0, 2) >= 0) n++;
    }
}
console.log('sinapsis creadas:', n);
console.log('delayBuffer counts iniciales:', sub.delayBuffer.map(s => s.count).join(','));
console.log('delayHead inicial:', sub.delayHead);

// Forzar disparo de las presinápticas inyectando corriente
let spikesPost = [];
for (let t = 1; t <= 120; t++) {
    if (t === 5 || t === 50 || t === 90) {
        for (let s = 0; s < 20; s++) sub.v[s] = 25;   // casi umbral
    }
    sub.step(null, null);
    const postSpikes = sub.spikesCurrent.filter(i => i >= 20).length;
    if (t % 10 === 0 || postSpikes > 0) {
        console.log(`tick ${t}: spikesTotal=${sub.spikesCurrent.length} post=${postSpikes} delayHead=${sub.delayHead} counts=${sub.delayBuffer.filter(s=>s.count>0).length}slots`);
    }
    spikesPost.push(postSpikes);
}
console.log('\nspikes post totales:', spikesPost.reduce((a, b) => a + b, 0));
console.log('delayBuffer counts finales:', sub.delayBuffer.map(s => s.count).join(','));
