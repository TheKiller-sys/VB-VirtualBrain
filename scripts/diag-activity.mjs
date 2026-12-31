// scripts/diag-activity.mjs — diagnóstico rápido de actividad por población.
// Importar SystemCore PRIMERO (orden del composition root): NeuralArchitect
// depende de systemCore y el ciclo se rompe sólo en este orden.
import { systemCore } from '../src/core/SystemCore.js';
import { NeuralArchitect } from '../src/ai/NeuralArchitect.js';

const arch = new NeuralArchitect();
arch.initialize({});
if (arch.clock) arch.clock.maxSubstepsPerGovern = 100;

console.log('warmupUntil en', Math.round((arch._warmupUntil - Date.now()) / 1000), 's');

// esperar a que pase el warmup real
while (Date.now() < (arch._warmupUntil || 0)) {
    arch.govern({}, 500);
}

for (let g = 0; g < 20; g++) arch.govern({}, 500);

const rows = [];
for (const [name, act] of arch.substrate.activity) {
    rows.push([name, (act.rateEMA * 1000).toExponential(3), act.spikes ?? 0]);
}
rows.sort((a, b) => Number(b[1]) - Number(a[1]));
console.log('\npoblación                              Hz          spikes');
for (const [n, hz, sp] of rows) console.log(n.padEnd(38), String(hz).padEnd(12), sp);

const aff = arch.getAffectiveState();
console.log('\naffective:', JSON.stringify({
    fear: aff.fear, reward: aff.reward, alertness: aff.alertness,
    calm: aff.calm, focus: aff.focus, memoryLoad: aff.memoryLoad,
}));
console.log('mod emotional:', JSON.stringify(arch.getModuleModulation('emotional', 1.0)));
console.log('mod cognitive:', JSON.stringify(arch.getModuleModulation('cognitive', 1.0)));

const st = arch.getState();
console.log('\nE/I balance:', st.excitationInhibitionBalance, 'health:', st.health, 'meanSpikeRate:', st.meanSpikeRate);
