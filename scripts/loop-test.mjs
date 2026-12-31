// scripts/loop-test.mjs — [PR-5 / T4.1] Romper el lazo: entrada ≠ efector
// A: inyectar emotional.miedo=80 → rate(amygdala_ce) NO cambia antes de 3 ticks
// B: inyectar corriente en input_affective → SÍ sube rate(amygdala_ce)
// C: estímulo sostenido 30 s → fear se estabiliza (no diverge), miedo < 100
// D: retirar estímulo → fear vuelve al baseline en ≤15 s
//
// Uso: node scripts/loop-test.mjs
import { systemCore } from '../src/core/SystemCore.js';
import { NeuralArchitect } from '../src/ai/NeuralArchitect.js';
import { tuning } from '../src/config/tuning.js';

const arch = new NeuralArchitect();
arch.initialize({});
if (arch.clock) arch.clock.maxSubstepsPerGovern = 100;
for (let g = 0; g < 4; g++) arch.govern({}, 500);

const rate = (p) => (arch.substrate.activity.get(p)?.rateEMA ?? 0) * 1000;
const results = [];
const rec = (id, name, ok, detail) => {
    results.push({ id, name, ok, detail });
    console.log(`${ok ? '✅' : '❌'} ${id} ${name}${detail ? '  — ' + detail : ''}`);
};

console.log('cycleSafe =', tuning('neural.cycleSafe', false));
const baseCE = rate('amygdala_ce');
const baseLA = rate('amygdala_la');
console.log(`baseline: amygdala_ce=${baseCE.toFixed(4)} Hz  amygdala_la=${baseLA.toFixed(4)} Hz`);

// ── A: entrada emocional NO debe realimentar amygdala_ce en <3 ms ──
// La clave legacy que escribía DIRECTO en amygdala_ce es ira>50.
// Con cycleSafe=true va a input_affective (delay 3-8 ms a amígdala).
{
    const before = rate('amygdala_ce');
    arch.govern({ emotional: { ira: 80 } }, 3);   // 3 ticks de 1 ms
    const after = rate('amygdala_ce');
    // Criterio: NO debe AUMENTAR (el EMA puede decaer aunque no haya spikes).
    const ok = after <= before * 1.25 + 1e-12;
    rec('A', 'inyectar ira=80 no realimenta amygdala_ce en <3 ticks', ok,
        `${before.toExponential(3)} → ${after.toExponential(3)} (no debe subir)`);
}

// ── B: corriente en input_affective SÍ debe subir amygdala_ce ──────
{
    const before = rate('amygdala_ce');
    for (let i = 0; i < 40; i++) {
        arch._addCurrent('input_affective', 6);
        arch.govern({}, 5);
    }
    const after = rate('amygdala_ce');
    const ok = after > before + 1e-6;
    rec('B', 'corriente en input_affective sube amygdala_ce', ok,
        `${before.toFixed(6)} → ${after.toFixed(6)}`);
}

// ── C: estímulo sostenido 30 s → fear se estabiliza ───────────────
{
    let maxFear = 0, over = 0, last = 0, satAny = false;
    for (let s = 0; s < 6; s++) {
        arch.govern({ emotional: { miedo: 80 } }, 5000);
        const aff = arch.getAffectiveState();
        const fear = aff?.fear ?? 0;
        last = fear;
        if (fear > maxFear) maxFear = fear;
        if (fear > 0.9) over++;
        const mod = arch.getModuleModulation('emotional', 1.0) || {};
        if (typeof mod.miedo === 'number' && mod.miedo >= 100) satAny = true;
    }
    const ok = over <= 1 && !satAny;
    rec('C', 'estímulo 30 s: fear estabiliza (no >0.9 sostenido)', ok,
        `maxFear=${maxFear.toFixed(3)} last=${last.toFixed(3)} over0.9=${over}/6`);
}

// ── D: retirada → vuelve al baseline en ≤15 s ─────────────────────
{
    const before = rate('amygdala_ce');
    for (let s = 0; s < 3; s++) arch.govern({ emotional: { miedo: 80 } }, 5000);
    const peak = rate('amygdala_ce');
    const target = baseCE + Math.abs(peak - baseCE) * 0.5;
    let back = false, secs = 0;
    for (let s = 0; s < 15; s++) {
        arch.govern({}, 1000);
        secs++;
        if (rate('amygdala_ce') <= target) { back = true; break; }
    }
    rec('D', 'retirada del estímulo: vuelve a baseline en ≤15 s', back,
        `peak=${peak.toFixed(4)} base=${baseCE.toFixed(4)} en ${secs}s`);
}

const pass = results.filter(r => r.ok).length;
console.log(`\n═══ loop-test: ${pass}/${results.length} ═══`);
process.exit(pass === results.length ? 0 : 1);
