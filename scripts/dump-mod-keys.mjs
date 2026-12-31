// scripts/dump-mod-keys.mjs — claves REALES de module.state (base de T5.3).
import { bootNeural, systemCore } from './lib/boot-headless.mjs';

const arch = bootNeural({ settleGoverns: 2 });
void arch;

for (const m of ['emotional', 'cognitive', 'biochemical', 'motivation', 'motor', 'memory']) {
    const mod = systemCore.modules.get(m);
    if (!mod) { console.log(m, 'NO REGISTRADO'); continue; }
    const keys = Object.keys(mod.state || {})
        .filter(k => typeof mod.state[k] === 'number')
        .map(k => `${k}[${mod.state[k]}]`);
    console.log(`\n### ${m} (${keys.length} numéricas)`);
    console.log(keys.join('  '));
}
process.exit(0);
