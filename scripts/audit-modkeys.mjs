// scripts/audit-modkeys.mjs — [PR-1 / T0.2] cierre de la auditoría de claves.
//
// Dos comprobaciones:
//   A) ESTÁTICA — toda clave de neuralReadout.MODULATION existe en module.state
//      (los módulos se inicializan ANTES de leer state: si no, state está vacío
//      y TODAS las claves salen "inexistentes" → falso positivo masivo).
//   B) DINÁMICA — _modKeyAudit.unknown tras un ciclo de feedback bajo estímulo.
//
// Uso: node scripts/audit-modkeys.mjs
import fs from 'node:fs';
import { bootNeural, forceFeedback, systemCore } from './lib/boot-headless.mjs';
import { MODULATION } from '../src/config/neuralReadout.js';

const arch = bootNeural({ settleGoverns: 4 });
void arch;

// ── A) ESTÁTICA ───────────────────────────────────────────────────────────
// Módulos declarados en MODULATION que NO son destino de feedback
// (SystemCore._applyNeuralFeedback `targets` = emotional, cognitive,
// biochemical, motivation, motor, memory). Sus claves nunca se emiten, así
// que no se auditan: es deuda declarada, no un fallo.
const NOT_A_FEEDBACK_TARGET = new Set(['personality']);

const staticUnknown = [];
const staticOk = [];
for (const [modName, table] of Object.entries(MODULATION)) {
    if (NOT_A_FEEDBACK_TARGET.has(modName)) continue;
    const mod = systemCore.modules.get(modName);
    if (!mod) { staticUnknown.push(`${modName}:<módulo ausente>`); continue; }
    const state = mod.state || {};
    for (const key of Object.keys(table)) {
        if (state[key] === undefined) staticUnknown.push(`${modName}.${key}`);
        else staticOk.push(`${modName}.${key}`);
    }
}

// ── B) DINÁMICA ───────────────────────────────────────────────────────────
const STIM = {
    environment: { peligro: 80, recompensas: 80, eventos: [{ severidad: 0.9, tipo: 'amenaza' }] },
    emotional: { miedo: 80, alegria: 80 },
    cognitive: { atencion: 80, carga: 80 },
    motivation: { state: { nivelActivacion: 0.9 } },
};
for (let i = 0; i < 6; i++) {
    arch.govern(STIM, 3000);
    forceFeedback();
}
const audit = systemCore._modKeyAudit || { seen: new Set(), unknown: new Set(), noop: new Set() };
const unknown = [...audit.unknown];
const seen = [...audit.seen];
const noop = [...(audit.noop || [])];

const ok = staticUnknown.length === 0 && unknown.length === 0;

console.log('═══════════════════════════════════════════════════');
console.log('  AUDIT-MODKEYS — [PR-1 / T0.2]');
console.log('═══════════════════════════════════════════════════');
console.log(`claves declaradas en MODULATION: ${staticOk.length + staticUnknown.length}`);
console.log(`A) estática — claves que NO existen en module.state: ${staticUnknown.length}`);
if (staticUnknown.length) console.log('   ' + staticUnknown.join(', '));
console.log(`B) dinámica — claves vistas en runtime: ${seen.length}`);
console.log(`   desconocidas en runtime: ${unknown.length}${unknown.length ? ' → ' + unknown.join(', ') : ''}`);
console.log(`   módulos que devolvieron false en applyModulation: ${noop.length}${noop.length ? ' → ' + noop.join(', ') : ''}`);
console.log(ok ? '\n✅ audit-modkeys verde' : '\n❌ audit-modkeys FAIL');

fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync('docs/modkey-audit.json', JSON.stringify({
    at: new Date().toISOString(),
    staticUnknown, seen, unknown, noop,
    declared: staticOk, ok,
}, null, 2));
console.log('📄 docs/modkey-audit.json escrito');
process.exit(ok ? 0 : 1);
