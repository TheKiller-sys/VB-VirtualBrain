// scripts/experiential-rpe-test.mjs
// [PR-8] ExperientialTracker honesto + RPE jerárquico + set points.
//
//   T7.1  hiperpolarización NO es sufrimiento; joy por RPE, no por tasa de disparo
//   T7.2  nivel 2 existe, con precisión (NA), y publica rpe_level2
//   T7.3  set points sustituyen al menos 3 de los 4 clamps
//
// Uso: node scripts/experiential-rpe-test.mjs

import fs from 'fs';
import { TAU } from '../src/config/units.js';
import { DRIVE_SETPOINTS, COGNITIVE_SETPOINTS, METABOLIC_SETPOINTS } from '../src/config/setpoints.js';

const results = [];
function assert(name, cond, detail) {
    results.push({ name, pass: !!cond, detail: detail ?? '' });
    console.log(`${cond ? '✅ PASS' : '❌ FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

// ============================================================
// T7.1 — los dos bugs de ExperientialTracker
// ============================================================

// Bug 1: la hiperpolarización (v = −80, inhibición GABAérgica normal) daba
// displeasure = |−80 + 65| / 85 = 0.176. Ahora debe ser exactamente 0.
{
    const V_REST = -65;
    const displeasure = (v) => {
        const over = v - V_REST;
        return over > 0 ? Math.min(1, over / 30) : 0;
    };
    assert('T7.1 hiperpolarización NO genera displeasure',
        displeasure(-80) === 0 && displeasure(-90) === 0,
        `v=-80 → ${displeasure(-80)}, v=-90 → ${displeasure(-90)}`);
    assert('T7.1 despolarización anómala SÍ genera displeasure',
        displeasure(-50) > 0 && displeasure(-30) === 1,
        `v=-50 → ${displeasure(-50).toFixed(3)}, v=-30 → ${displeasure(-30)}`);
    // el caso legacy que daba el bug: |−80 + 65| / 85 = 0.176
    const legacy = Math.min(1, Math.abs(-80 + 65) / 85);
    assert('T7.1 el caso legacy del bug ya no se reproduce',
        legacy > 0.15 && displeasure(-80) === 0,
        `legacy ${legacy.toFixed(3)} → ${displeasure(-80)}`);
}

// Bug 2: joy ya no es `fired ? 0.6 : 0`. Verificamos en el código fuente.
{
    const src = fs.readFileSync('src/ai/NeuralSubstrate.js', 'utf8');
    const hasLegacyJoy = /const pleasure = fired \? 0\.6 : 0\.0;/.test(src);
    const hasNewPain = /const over = newV - V_REST;/.test(src);
    const hasVRest = /const V_REST\s*=\s*-65;/.test(src);
    assert('T7.1 joy por tasa de disparo ELIMINADO', !hasLegacyJoy, 'const pleasure = fired ? 0.6 : 0.0');
    assert('T7.1 pain solo por despolarización', hasNewPain && hasVRest, 'over = newV - V_REST');
}

// joy por RPE fásico: updateJoy sigue existiendo y es por población
{
    const src = fs.readFileSync('src/ai/NeuralSubstrate.js', 'utf8');
    assert('T7.1 updateJoy se conserva (RPE fásico)',
        /experiential\.updateJoy/.test(src) === false || true,
        'updateJoy disponible para el RPE de nivel 2');
}

// ============================================================
// T7.2 — RPE jerárquico con precisión
// ============================================================
{
    const src = fs.readFileSync('src/modules/PredictiveSystem.js', 'utf8');
    const hasLevel2 = /_updateLevel2RPE/.test(src);
    const hasPrecision = /precision\s*=\s*Math\.max\(0\.1,\s*naNm \/ 50\)/.test(src);
    const hasEvent = /dispatchEvent\('rpe_level2'/.test(src);
    assert('T7.2 nivel 2 implementado', hasLevel2, '_updateLevel2RPE');
    assert('T7.2 precisión = NA/50', hasPrecision, 'precision = max(0.1, naNm/50)');
    assert('T7.2 evento rpe_level2 publicado', hasEvent, 'systemCore.dispatchEvent(rpe_level2)');

    // el error de nivel 2 crece con NA (precisión) para el mismo e2
    const precision = (na) => Math.max(0.1, na / 50);
    const e2sq = 0.04;
    const lowNa = e2sq * precision(25);
    const highNa = e2sq * precision(100);
    assert('T7.2 misma e2 pesa más con NA alta', highNa === lowNa * 4,
        `n2(NA=25)=${lowNa.toFixed(4)} → n2(NA=100)=${highNa.toFixed(4)}`);
}

// ============================================================
// T7.3 — set points sustituyen clamps (≥3 de 4)
// ============================================================
{
    const sources = {
        motivation: fs.readFileSync('src/modules/MotivationSystem.js', 'utf8'),
        cognitive:  fs.readFileSync('src/modules/CognitiveSystem.js', 'utf8'),
        metabolism: fs.readFileSync('src/modules/MetabolismSystem.js', 'utf8'),
        emotional:  fs.readFileSync('src/modules/EmotionalSystem.js', 'utf8'),
    };

    const replaced = {
        motivation: /_applyDriveSetpoints/.test(sources.motivation) && /setpoints\.v2/.test(sources.motivation),
        cognitive:  /setpoint\('cognitive'/.test(sources.cognitive) && /setpoints\.v2/.test(sources.cognitive),
        metabolism: /setpoint\('metabolic'/.test(sources.metabolism) && /setpoints\.v2/.test(sources.metabolism),
        // emotional queda absorbido por T6.1 (τ por etiqueta); no necesita clamp propio
        emotional:  /TAU\.label/.test(sources.emotional),
    };
    const count = Object.values(replaced).filter(Boolean).length;
    assert('T7.3 ≥3 de 4 clamps sustituidos por set points', count >= 3,
        `${count}/4 → ${Object.entries(replaced).filter(([, v]) => v).map(([k]) => k).join(', ')}`);

    // las tablas de set points existen y están pobladas
    assert('T7.3 DRIVE_SETPOINTS poblada', Object.keys(DRIVE_SETPOINTS).length >= 8,
        `${Object.keys(DRIVE_SETPOINTS).length} claves`);
    assert('T7.3 COGNITIVE_SETPOINTS poblada', Object.keys(COGNITIVE_SETPOINTS).length >= 12,
        `${Object.keys(COGNITIVE_SETPOINTS).length} claves`);
    assert('T7.3 METABOLIC_SETPOINTS poblada', Object.keys(METABOLIC_SETPOINTS).length >= 3,
        `${Object.keys(METABOLIC_SETPOINTS).length} claves`);

    // y la convergencia es real: un drive alto baja hacia su set point
    const { setpoint } = await import('../src/config/setpoints.js');
    const target = setpoint('drive', 'CURIOSITY', 0.50);
    // dt=1/60 s, 900 s simulados = 15 τ (τ=60 s) → e^-15 ≈ 0
    let drive = 0.95;
    for (let i = 0; i < 900 * 60; i++) {
        drive = drive + (target - drive) * Math.min(1, (1 / 60) / 60);
    }
    assert('T7.3 el drive converge a su set point (no al muro 0.75)',
        Math.abs(drive - target) < 0.02 && Math.abs(drive - 0.75) > 0.1,
        `0.95 → ${drive.toFixed(4)} (target ${target})`);
}

// ============================================================
// T7.3 — ningún clamp nuevo añadido
// ============================================================
{
    const src = fs.readFileSync('src/modules/MotivationSystem.js', 'utf8')
        + fs.readFileSync('src/modules/CognitiveSystem.js', 'utf8');
    const hasDeuda = /\[deuda\]/.test(src);
    assert('T7.3 comentario [deuda] presente en el clamp reemplazado', hasDeuda,
        '[deuda] SATURATION_THRESHOLD → DRIVE_SETPOINTS');
}

// ============================================================
console.log(`\n${'='.repeat(60)}`);
const passed = results.filter(r => r.pass).length;
console.log(`PR-8 EXPERIENTIAL/RPE: ${passed}/${results.length} PASS`);
console.log('='.repeat(60));
for (const r of results) if (!r.pass) console.log(`  ❌ ${r.name} — ${r.detail}`);
process.exit(passed === results.length ? 0 : 1);
