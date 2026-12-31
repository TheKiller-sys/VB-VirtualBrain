// scripts/audit-registry.mjs — [PR-1 / T0.1]
// Audita que todo modules.get('X') tenga un registerModule('X', …) en el repo.
//
// NOTA: auditoría ESTÁTICA a propósito. Las llamadas a registerModule viven en
// el composition root (server.js) y en auto-registros de módulos, así que
// arrancar un `new SystemCore()` aislado daría ~30 falsos positivos.

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SKIP = new Set(['node_modules', '.git', '.aether', 'exports', 'dist', 'build']);
const KNOWN_ABSENT = new Set([
    // Nombres consultados con modules.get('X') que NO se registran como módulo.
    // Todos los call-sites usan optional chaining y caen a fallback; ninguno
    // está en `targets` de SystemCore.applyNeuralFeedback (2909-2916).
    'language',          // LocalLLM/DelegationRouter: acceso opcional, fallback interno
    'languageBridge',    // DelegationRouter: acceso opcional
    'responseGenerator', // DelegationRouter: acceso opcional (importa el singleton)
    'conversationManager', // SystemCore/LocationCuriosity: acceso opcional
    'selfCore',          // NarrativeLLMService: case-mismatch con 'selfcore' (minúscula)
    'heartbeat',         // SystemCore: opcional
    'neuralArchitect',   // SleepSystem: es propiedad (this.neuralArchitect), no módulo
    'coherence',         // VerifierCritic: opcional
    'sal',               // VolitionalThinking/MetaLearner: opcional
    'curiosityEngine',   // VolitionEngine: opcional
    'thoughtPipeline',   // VolitionEngine: opcional
]);

function walk(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (SKIP.has(e.name)) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (/\.(js|mjs)$/.test(e.name)) out.push(p);
    }
    return out;
}

const files = walk(ROOT);
const registered = new Set();
const requested = new Map(); // name → [files]

const RE_REG = /registerModule\s*\(\s*['"]([A-Za-z0-9_]+)['"]/g;
const RE_GET = /modules\s*(?:\?\.|\.)\s*get\s*\(\s*['"]([A-Za-z0-9_]+)['"]/g;

for (const f of files) {
    const txt = fs.readFileSync(f, 'utf8');
    let m;
    while ((m = RE_REG.exec(txt))) registered.add(m[1]);
    RE_REG.lastIndex = 0;
    while ((m = RE_GET.exec(txt))) {
        const name = m[1];
        if (!requested.has(name)) requested.set(name, []);
        requested.get(name).push(path.relative(ROOT, f));
    }
    RE_GET.lastIndex = 0;
}

const missing = [];
for (const [name, where] of requested) {
    if (registered.has(name)) continue;
    if (KNOWN_ABSENT.has(name)) continue;
    missing.push({ name, where: [...new Set(where)].slice(0, 4) });
}

console.log('═══════════════════════════════════════════════════');
console.log('  AUDIT-REGISTRY — [PR-1 / T0.1]');
console.log('═══════════════════════════════════════════════════');
console.log(`registrados (estático): ${registered.size}`);
console.log(`solicitados via modules.get: ${requested.size}`);
console.log(`sin registro: ${missing.length}`);

if (missing.length) {
    console.log('\n❌ MÓDULOS SOLICITADOS SIN registerModule:');
    for (const m of missing) {
        console.log(`   · ${m.name}  ← ${m.where.join(', ')}`);
    }
    process.exit(1);
}

console.log('\n✅ audit-registry verde: todos los modules.get() tienen registro.');
process.exit(0);
