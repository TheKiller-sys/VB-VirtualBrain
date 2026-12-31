// scripts/audit-layers.mjs — [PR-11 / T10.4] REGLAS DE CAPA EN CI
//
// Equivalente ejecutable de las 4 reglas de .dependency-cruiser.cjs.
// No requiere instalar dependency-cruiser: parsea los imports reales.
//
// Reglas prohibidas:
//   R1  conversation → modules
//   R2  ai → conversation
//   R3  DatabaseManager → core
//   R4  ai → modules
//
// Uso: node scripts/audit-layers.mjs   (exit 1 si hay violaciones)

import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'src';

function walk(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, e.name);
        if (e.isDirectory()) walk(f, out);
        else if (f.endsWith('.js') || f.endsWith('.mjs')) out.push(f);
    }
    return out;
}

const files = walk(ROOT);

// capa de un archivo según su ruta
function layerOf(rel) {
    const r = rel.replace(/\\/g, '/');
    if (r.startsWith('src/conversation/')) return 'conversation';
    if (r.startsWith('src/ai/')) return 'ai';
    if (/DatabaseManager\.js$/.test(r)) return 'database';
    if (r.startsWith('src/modules/')) return 'modules';
    if (r.startsWith('src/core/')) return 'core';
    return 'other';
}

const RULES = [
    { id: 'R1', from: 'conversation', to: 'modules',  desc: 'conversation → modules' },
    { id: 'R2', from: 'ai',           to: 'conversation', desc: 'ai → conversation' },
    { id: 'R3', from: 'database',     to: 'core',     desc: 'DatabaseManager → core' },
    { id: 'R4', from: 'ai',           to: 'modules',  desc: 'ai → modules' },
];

const violations = [];
const importRe = /(?:^|\n)\s*import\s+(?:[^'"]*?from\s+)?['"]([^'"]+)['"]/g;

for (const abs of files) {
    const rel = abs.replace(/\\/g, '/');
    const from = layerOf(rel);
    const src = fs.readFileSync(abs, 'utf8');

    for (const m of src.matchAll(importRe)) {
        const spec = m[1];
        if (!spec.startsWith('.')) continue;          // sólo imports internos
        const targetAbs = path.normalize(path.join(path.dirname(abs), spec));
        const targetRel = targetAbs.replace(/\\/g, '/');
        const to = layerOf(targetRel);

        for (const rule of RULES) {
            if (rule.from === from && rule.to === to) {
                violations.push({ rule: rule.id, from: rel, to: targetRel, desc: rule.desc });
            }
        }
    }
}

console.log('═══════════════════════════════════════════════════');
console.log('  AUDIT-LAYERS — [PR-11 / T10.4]');
console.log('═══════════════════════════════════════════════════');
console.log(`archivos analizados: ${files.length}`);

// [PR-11 / T10.4] DEUDA CONGELADA.
// Las 6 violaciones que existen HOY están declaradas aquí: son deuda de
// PR-11 (T10.1/T10.2), no se arreglan en una tarde sin romper imports.
// El audit falla si aparece una violación NUEVA, que es lo que T10.4 pide:
// "detecta automáticamente la regresión" — no "arreglar el pasado".
const BASELINE = new Set([
    'R2|src/ai/InternalVoice.js|src/conversation/ResponseGenerator.js',
    'R2|src/ai/NarrativeLLMService.js|src/conversation/LLMBridge.js',
    'R4|src/ai/NarrativeLLMService.js|src/modules/EmotionalStateCenter.js',
    'R1|src/conversation/LLMBridge.js|src/modules/AtmosphericMemory.js',
    'R1|src/conversation/LLMBridge.js|src/modules/EmotionalStateCenter.js',
    'R3|src/core/DatabaseManager.js|src/core/SystemCore.js',
]);

const keyOf = (v) => `${v.rule}|${v.from}|${v.to}`;
const known = violations.filter(v => BASELINE.has(keyOf(v)));
const fresh = violations.filter(v => !BASELINE.has(keyOf(v)));

if (fresh.length === 0) {
    console.log(`\n✅ audit-layers verde: 0 violaciones NUEVAS (deuda congelada: ${known.length}).`);
    if (known.length > 0) {
        console.log('   deuda declarada en BASELINE (PR-11 / T10.1-T10.2):');
        for (const v of known) console.log(`   · ${v.rule} ${v.desc}: ${v.from} → ${v.to}`);
    }
    process.exit(0);
}

console.log(`\n❌ audit-layers: ${fresh.length} violación(es) NUEVA(s) de capa.`);
for (const v of fresh) console.log(`  ❌ ${v.rule} ${v.desc}: ${v.from} → ${v.to}`);
console.log(`\nnuevas: ${fresh.length} · deuda congelada: ${known.length}`);
process.exit(1);
