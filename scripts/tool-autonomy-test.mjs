// scripts/tool-autonomy-test.mjs
// [PR-10] Autonomía instrumental: intención → tool → acción, con gate auditable.
//
//   T9.1  toolIntents.js: intención → tool + parámetros (fuente única)
//   T9.2  ActionGate único (sustituye 4 gates dispersos)
//   T9.3  ActionRouter: cierra el lazo razonamiento → acción
//   T9.4  SlotFiller honesto (valida esquema; no inventa {query: texto})
//   T9.5  nombres reales + _desireToText estructurado
//   T9.6  whitelist DERIVADA (~30 de lectura, 0 de escritura)
//   T9.7  razón de no-uso tipificada
//
// Uso: node scripts/tool-autonomy-test.mjs

import fs from 'fs';
import { TOOL_INTENTS, AUTONOMOUS_TOOLS, isAutonomous, toolForDrive, extractSlots } from '../src/config/toolIntents.js';
import { fillSlots } from '../src/core/tools/SlotFiller.js';

const results = [];
function assert(name, cond, detail) {
    results.push({ name, pass: !!cond, detail: detail ?? '' });
    console.log(`${cond ? '✅ PASS' : '❌ FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

// ============================================================
// T9.1 — tabla de intenciones
// ============================================================
{
    const total = Object.keys(TOOL_INTENTS).length;
    assert('T9.1 TOOL_INTENTS poblada', total >= 45, `${total} tools declaradas`);

    // coherencia: ninguna tool de escritura es autónoma
    const writes = Object.entries(TOOL_INTENTS).filter(([, v]) => v.write === true);
    const badWrites = writes.filter(([, v]) => v.autonomous === true);
    assert('T9.1 ninguna tool de escritura es autónoma', badWrites.length === 0,
        `${writes.length} de escritura, ${badWrites.length} autónomas (debe ser 0)`);

    // toda tool con extract debe tener slots
    const badExtract = Object.entries(TOOL_INTENTS).filter(([, v]) => v.extract && !(v.slots?.length));
    assert('T9.1 todo extract tiene slots', badExtract.length === 0,
        `${badExtract.length} incoherentes`);
}

// ============================================================
// T9.6 — whitelist derivada
// ============================================================
{
    const n = AUTONOMOUS_TOOLS.length;
    assert('T9.6 whitelist derivada (antes 4 literales)', n >= 25, `${n} tools autónomas`);
    assert('T9.6 ninguna write en AUTONOMOUS_TOOLS',
        AUTONOMOUS_TOOLS.every(t => TOOL_INTENTS[t].write !== true),
        'todas de lectura');
    const src = fs.readFileSync('src/core/tools/ToolIntentDetector.js', 'utf8');
    assert('T9.6 ToolIntentDetector usa AUTONOMOUS_TOOLS (no lista literal)',
        /new Set\(AUTONOMOUS_TOOLS\)/.test(src),
        'whitelist derivada, no literal');
}

// ============================================================
// T9.2 — ActionGate
// ============================================================
{
    const { ActionGate } = await import('../src/core/ActionGate.js');
    const gate = new ActionGate();

    // tool de escritura → denegada
    const r1 = gate.canExecute({ toolName: 'email_send' });
    assert('T9.2 gate deniega escritura', r1.ok === false && r1.reason === 'not_autonomous',
        `email_send → ${r1.reason}`);

    // tool desconocida → denegada
    const r2 = gate.canExecute({ toolName: 'serper_search' });
    assert('T9.2 gate deniega tool inexistente', r2.ok === false && r2.reason === 'unknown_tool',
        `serper_search → ${r2.reason}`);

    // tool de lectura → permitida
    const r3 = gate.canExecute({ toolName: 'web_search', intentHash: 'h1' });
    assert('T9.2 gate permite lectura', r3.ok === true, `web_search → ${r3.reason}`);

    // cooldown: la segunda inmediata se deniega
    const r4 = gate.canExecute({ toolName: 'web_search', intentHash: 'h2' });
    assert('T9.2 cooldown por tool', r4.ok === false && r4.reason === 'cooldown',
        `segunda inmediata → ${r4.reason}`);

    // anti-duplicado: con cooldown reseteado, el mismo intentHash se deniega
    gate.reset();
    gate.canExecute({ toolName: 'get_news', intentHash: 'dup' });
    const r5 = gate.canExecute({ toolName: 'get_news', intentHash: 'dup' });
    assert('T9.2 anti-duplicado por intentHash', r5.ok === false && r5.reason === 'duplicate',
        `mismo hash → ${r5.reason}`);
}

// ============================================================
// T9.3 — ActionRouter existe y es el único consumidor
// ============================================================
{
    const src = fs.readFileSync('src/core/ActionRouter.js', 'utf8');
    assert('T9.3 ActionRouter existe y despacha vía toolDispatcher',
        /tryDispatch/.test(src) && /actionGate\.canExecute/.test(src),
        'TOOL_INTENTS → SlotFiller → ActionGate → tryDispatch');

    const server = fs.readFileSync('server.js', 'utf8');
    assert('T9.3 ActionRouter/ActionGate registrados en el composition root',
        /registerModule\('actionRouter'/.test(server) && /registerModule\('actionGate'/.test(server),
        'server.js');

    const vol = fs.readFileSync('src/modules/VolitionEngine.js', 'utf8');
    assert('T9.3 VolitionEngine enruta por ActionRouter',
        /router\.route\(/.test(vol),
        'use_tool → actionRouter.route');

    const plan = fs.readFileSync('src/core/PlanExecutor.js', 'utf8');
    void plan;
}

// ============================================================
// T9.4 — SlotFiller honesto
// ============================================================
{
    const r = fillSlots('math_eval', 'cuanto es 2+2');
    assert('T9.4 fillSlots(math_eval) extrae la expresión',
        r.ok === true && r.args?.expression?.includes('2+2'),
        JSON.stringify(r.args));

    const w = fillSlots('web_search', 'busca la teoría de cuerdas');
    assert('T9.4 fillSlots(web_search) extrae query real',
        w.ok === true && /cuerdas/.test(w.args?.query || ''),
        JSON.stringify(w.args));

    // tool sin extractor conocida: NO debe devolver {query: texto entero} a ciegas
    const unknown = fillSlots('youtube_transcript', 'esto es una prueba');
    assert('T9.4 tool sin extractor NO recibe {query: texto entero}',
        unknown.ok === false || unknown.args?.query === undefined
            || Object.keys(unknown.args || {}).length === 0,
        JSON.stringify(unknown));

    const src = fs.readFileSync('src/core/tools/SlotFiller.js', 'utf8');
    assert('T9.4 SlotFiller valida contra el esquema real',
        /_schemaOf/.test(src) && /parameters.*required|required/.test(src),
        '_schemaOf + required');
}

// ============================================================
// T9.5 — nombres reales + _desireToText estructurado
// ============================================================
{
    // Se ignoran los comentarios: los nombres antiguos se mencionan en la
    // cabecera explicando QUÉ se eliminó, no en el código.
    const stripComments = (src) => src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/([^:])\/\/.*$/gm, '$1');

    const vol = stripComments(fs.readFileSync('src/modules/VolitionEngine.js', 'utf8'));
    assert('T9.5 serper_search/newsapi eliminados de VolitionEngine (código)',
        !/serper_search/.test(vol) && !/newsapi/.test(vol),
        'usan web_search / get_news');
    assert('T9.5 no-uso de tool ya no es silencioso',
        /volition_tool_unavailable/.test(vol),
        'evento al no estar disponible');

    const ia = stripComments(fs.readFileSync('src/ai/InternalAI.js', 'utf8'));
    assert('T9.5 _desireToText devuelve estructura, no plantilla',
        /desire: desire\.id/.test(ia) && /drive,/.test(ia) && !/algo interesante/.test(ia),
        '{desire, drive, target, strength}');

    // toolForDrive mapea un drive real
    const t = toolForDrive('LEARNING');
    assert('T9.5 toolForDrive(LEARNING) → tool real',
        typeof t === 'string' && !!TOOL_INTENTS[t] && isAutonomous(t),
        String(t));
}

// ============================================================
// T9.7 — razón de no-uso tipificada
// ============================================================
{
    const src = fs.readFileSync('src/core/tools/ToolDispatcher.js', 'utf8');
    assert('T9.7 reason tipificada en ToolDispatcher',
        /byReason/.test(src) && /unconfigured/.test(src) && /circuit_open/.test(src),
        'byReason + unconfigured/circuit_open + tool_not_used');
}

// extracción concreta
{
    const e = extractSlots('web_search', 'busca la teoría de cuerdas');
    assert('T9.1 extractSlots produce el slot correcto',
        typeof e.query === 'string' && e.query.length > 3,
        JSON.stringify(e));
}

// ============================================================
console.log(`\n${'='.repeat(60)}`);
const passed = results.filter(r => r.pass).length;
console.log(`PR-10 TOOL AUTONOMY: ${passed}/${results.length} PASS`);
console.log('='.repeat(60));
for (const r of results) if (!r.pass) console.log(`  ❌ ${r.name} — ${r.detail}`);
process.exit(passed === results.length ? 0 : 1);
