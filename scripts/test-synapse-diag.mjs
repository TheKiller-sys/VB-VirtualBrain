// scripts/test-synapse-diag.mjs
// Diagnóstico: ¿cuánta conductancia se entrega por receptor y por qué
// AMPA (τ=5ms) mide menos que NMDA (τ=100ms)?
import { NeuralSubstrate } from '../src/ai/NeuralSubstrate.js';

const sub = new NeuralSubstrate({ maxNeurons: 200, maxSynapses: 5000, dt: 1.0, seed: 42 });
sub.createPopulation('pre', 50, 'RS');
sub.createPopulation('post', 50, 'RS');
sub.createPopulation('inh', 50, 'FS');

let n = 0;
for (let s = 0; s < 50; s++) {
    for (let d = 50; d < 100; d++) {
        if (sub.createSynapse(s, d, 1.0, 2) >= 0) n++;
    }
    for (let d = 100; d < 150; d++) {
        if (sub.createSynapse(s, d, 1.0, 2) >= 0) n++;
    }
}
console.log('sinapsis:', n);

// reparto de receptores
const cnt = [0, 0, 0, 0];
for (let k = 0; k < sub.nSynapses; k++) cnt[sub.synReceptor[k]]++;
console.log('receptores asignados [AMPA,NMDA,GABAA,GABAB]:', cnt.join(', '));

// forzar disparo de las 50 presinápticas cada 20 ticks
for (let t = 1; t <= 200; t++) {
    if (t % 20 === 5) for (let s = 0; s < 50; s++) sub.v[s] = 29;
    sub.step();
}
console.log('entregas totales:', sub.synapseModel.deliveries);
console.log('entregas por receptor:', sub.synapseModel.deliveriesByReceptor.join(', '));
console.log('conductancia media:', JSON.stringify(sub.synapseModel.meanConductance(sub.nNeurons)));
console.log('decay factors:', sub.synapseModel._decay.map(x => x.toFixed(5)).join(', '));
console.log('CONDUCTANCE_PER_WEIGHT:', sub.synapseModel.constructor.name);
process.exit(0);
