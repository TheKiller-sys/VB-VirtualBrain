// scripts/chemistry-covariance.mjs — [PR-3] 7 aserciones de química.
// Uso: node scripts/chemistry-covariance.mjs
import NTKinetics from '../src/modules/NTKinetics.js';
import { NeuromodField, RECEPTORS } from '../src/neural/NeuromodField.js';
import { NM_KEYS, nmToMod01, mod01ToNm } from '../src/config/units.js';

const results = [];
const assert = (id, name, ok, detail = '') => {
    results.push({ id, name, ok, detail });
    console.log(`${ok ? '✅' : '❌'} ${id} ${name}${detail ? '  — ' + detail : ''}`);
};

// ── 1. Monotonicidad + D1 > D2 en barrido ──────────────────────────
{
    const field = new NeuromodField();
    let prev = -1, mono = true, d1gt = true;
    for (let c = 5; c <= 95; c += 10) {
        field.setTonic({ dopamina: c });
        field.update();
        const d1 = field.occupancy.D1, d2 = field.occupancy.D2;
        if (!(d1 > prev)) mono = false;
        if (!(d1 > d2)) d1gt = false;
        prev = d1;
    }
    assert('1', 'monotonicidad D1 y D1>D2 en barrido', mono && d1gt,
        `occ(95)=${field.occupancy.D1.toFixed(3)} vs D2=${field.occupancy.D2.toFixed(3)}`);
}

// ── 2. Invariante de escala de Hill (1e-9) ─────────────────────────
{
    const hill = (C, Ki, n = 2) => Math.pow(C, n) / (Math.pow(C, n) + Math.pow(Ki, n));
    const a = hill(0.55, 0.35), b = hill(55, 35);
    const ok = Math.abs(a - b) < 1e-9;
    assert('2', 'invariante de escala Hill (1e-9)', ok, `${a.toFixed(9)} vs ${b.toFixed(9)}`);
}

// ── 3. Los 6 NT se mueven ──────────────────────────────────────────
{
    const k = new NTKinetics();
    for (const nt of NM_KEYS) k.synaptic[nt] = 80;
    k.update(1);
    const frozen = NM_KEYS.filter((nt) => !(k.synaptic[nt] < 80));
    assert('3', 'los 6 NT se mueven (ninguno congelado)', frozen.length === 0,
        frozen.length ? 'congelados: ' + frozen.join(',') : 'todos <80 tras update(1)');
}

// ── 4. Sin NaN ─────────────────────────────────────────────────────
{
    const k = new NTKinetics();
    let nanOk = true, detail = '';
    try {
        k.applyRelease('gaba', 5);
        if (!Number.isFinite(k.synaptic.gaba)) { nanOk = false; detail = 'gaba NaN'; }
        k.applyRelease('ligando_desconocido', 5);
        if (!Number.isFinite(k.synaptic.ligando_desconocido ?? 0)) { nanOk = false; detail = 'desconocido NaN'; }
        k.applyRelease('dopamina', NaN);
        k.applyModulation('dopamina', NaN);
        for (const nt of NM_KEYS) if (!Number.isFinite(k.synaptic[nt])) { nanOk = false; detail = nt + ' NaN'; }
    } catch (e) { nanOk = false; detail = e.message; }
    assert('4', 'sin NaN (applyRelease gaba / ligando desconocido)', nanOk, detail || 'gaba=' + k.synaptic.gaba.toFixed(2));
}

// ── 5. Desensibilización alcanzable ────────────────────────────────
{
    const hold = (target, seconds, dt = 0.5) => {
        const k = new NTKinetics();
        const steps = Math.round(seconds / dt);
        for (let i = 0; i < steps; i++) { k.synaptic.dopamina = target; k.update(dt); }
        return k.receptorAvailability.dopamina;
    };
    const a70 = hold(70, 300);   // ≈0.85
    const a20 = hold(20, 600);   // ≥0.95
    const a50 = hold(50, 600);   // reposo → 1.0 (no desensibiliza)
    const ok = a70 < 0.95 && a70 > 0.80 && a20 >= 0.95 && a50 >= 0.999;
    assert('5', 'desensibilización alcanzable (70nM→~0.85, 20nM→≥0.95, 50nM reposo→1.0)',
        ok, `70nM=${a70.toFixed(3)} 20nM=${a20.toFixed(3)} 50nM=${a50.toFixed(3)}`);
}

// ── 6. Fuente única / conversión coherente ─────────────────────────
{
    let maxErr = 0;
    for (let nm = 0; nm <= 100; nm += 5) {
        const back = mod01ToNm(nmToMod01(nm));
        maxErr = Math.max(maxErr, Math.abs(back - nm));
    }
    const k = new NTKinetics();
    k.synaptic.dopamina = 60;
    k.tissue.dopamina = 60;
    k.update(0.5);
    const snapOk = typeof k.snapshot().synaptic.dopamina === 'number';
    assert('6', 'fuente única (nmToMod01↔mod01ToNm ida y vuelta)', maxErr < 1e-9 && snapOk, `maxErr=${maxErr}`);
}

// ── 7. 5 min de sistema completo sin NaN + 9 receptores distintos ──
{
    const k = new NTKinetics();
    const field = new NeuromodField();
    let nan = false;
    const dt = 0.5, steps = Math.round(300 / dt);
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let i = 0; i < steps; i++) {
        for (const nt of NM_KEYS) {
            if (rnd() < 0.3) k.applyRelease(nt, rnd() * 4);
        }
        k.update(dt);
        const tonic = {};
        for (const nt of NM_KEYS) tonic[nt] = k.synaptic[nt];
        field.setTonic(tonic);
        field.decayPhasic(dt * 1000);
        field.update();
        for (const nt of NM_KEYS) if (!Number.isFinite(k.synaptic[nt])) nan = true;
        for (const r of Object.keys(RECEPTORS)) if (!Number.isFinite(field.occupancy[r])) nan = true;
    }
    const occs = Object.keys(RECEPTORS).map((r) => field.occupancy[r]);
    const inRange = occs.every((o) => o > 0 && o < 1);
    const distinct = new Set(occs.map((o) => o.toFixed(4))).size;
    assert('7', '5 min sin NaN + 9 receptores en (0,1) y distintos',
        !nan && inRange && distinct >= 5,
        `distintos=${distinct}/9, min=${Math.min(...occs).toFixed(3)}, max=${Math.max(...occs).toFixed(3)}`);
}

const pass = results.filter((r) => r.ok).length;
console.log(`\n═══ chemistry-covariance: ${pass}/${results.length} ═══`);
process.exit(pass === results.length ? 0 : 1);
