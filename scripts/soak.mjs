// scripts/soak.mjs — [GATE] soak headless: 0 NaN, 0 pico >0.9 sostenido.
// Uso: node scripts/soak.mjs [--mins=1]
import { systemCore } from '../src/core/SystemCore.js';
import { NeuralArchitect } from '../src/ai/NeuralArchitect.js';

const MINS = Number((process.argv.find(a => a.startsWith('--mins=')) || '--mins=1').split('=')[1]);
const arch = new NeuralArchitect();
arch.initialize({});
if (arch.clock) arch.clock.maxSubstepsPerGovern = 100;
for (let g = 0; g < 4; g++) arch.govern({}, 500);

const totalSec = MINS * 60;
let nanCount = 0, over90 = 0, peakSustained = 0, worstFear = 0;
const CHUNK_MS = 5000;

for (let s = 0; s < totalSec; s += CHUNK_MS / 1000) {
    arch.govern({}, CHUNK_MS);
    const aff = arch.getAffectiveState();
    const fear = aff?.fear ?? 0;
    if (fear > worstFear) worstFear = fear;
    if (fear > 0.9) { over90++; peakSustained = Math.max(peakSustained, over90); } else over90 = 0;

    const ks = systemCore.modules.get('ntKinetics')?.snapshot?.() || {};
    for (const v of Object.values(ks.synaptic || {})) if (!Number.isFinite(v)) nanCount++;
    for (const v of Object.values(arch.substrate.activity || new Map())) {
        if (!Number.isFinite(v.rateEMA)) nanCount++;
    }
}

console.log('═══════════════════════════════════════════════════');
console.log('  SOAK — [GATE]');
console.log('═══════════════════════════════════════════════════');
console.log(`duración: ${MINS} min`);
console.log(`NaN detectados: ${nanCount}`);
console.log(`fear máximo: ${worstFear.toFixed(4)}`);
console.log(`fear > 0.9 sostenido (chunks consecutivos): ${peakSustained}`);
const ok = nanCount === 0 && peakSustained < 3;
console.log(ok ? '\n✅ soak OK' : '\n❌ soak FAIL');
process.exit(ok ? 0 : 1);
