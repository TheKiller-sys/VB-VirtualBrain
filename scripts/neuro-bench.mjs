// scripts/neuro-bench.mjs
// ============================================================
// BANCO DE PRUEBAS NEUROFISIOLÓGICO (sección 5 del audit)
// ============================================================
// Uso:
//   node scripts/neuro-bench.mjs [governs] [clave=valor ...]
//
// Ejemplos:
//   node scripts/neuro-bench.mjs 8 NEURO_CHARGE_PER_WEIGHT=0.02
//   node scripts/neuro-bench.mjs 20 NEURO_INH_GAIN=6
//   NEURO_BENCH_BUDGET=1000 node scripts/neuro-bench.mjs 20     ← modo sin tiempo real
//
// [§9] MODO SIN TIEMPO REAL
// Por defecto el reloj está limitado por maxSubstepsPerGovern
// (20 ticks = 20 ms biológicos por govern de 500 ms) → 25× más lento
// que tiempo real y las ventanas de análisis nunca se llenan.
// Con NEURO_BENCH_BUDGET=N se le permite a advance() consumir hasta
// N substeps por govern, así el banco evalúa DINÁMICA, no déficit de
// cómputo. El propio banco imprime saturatedFraction y droppedMs para
// que nunca se confundan las dos cosas.
// ============================================================

const argv = process.argv.slice(2);
const GOVERNS = Number(argv[0] || 20) || 20;

for (const arg of argv.slice(1)) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.+)$/.exec(arg);
    if (m) {
        process.env[m[1]] = m[2];
        console.log(`[bench] override ${m[1]}=${m[2]}`);
    }
}

const BUDGET = Number(process.env.NEURO_BENCH_BUDGET || 0) || 0;

// IMPORTANTE: replicar el orden de arranque de server.js. Existe un
// ciclo preexistente NeuralArchitect → SystemCore → … → InternalAI →
// NeuralArchitect. server.js lo rompe importando systemCore primero.
const { systemCore } = await import('../src/core/SystemCore.js');
const { NeuralArchitect } = await import('../src/ai/NeuralArchitect.js');

const arch = new NeuralArchitect();
console.log('[bench] inicializando arquitectura…');
const t0 = Date.now();
arch.initialize({});
console.log(`[bench] lista en ${Date.now() - t0} ms · ` +
    `${arch.substrate.nNeurons} neuronas · ${arch.substrate.nSynapses} sinapsis · ` +
    `escala=${arch.scaleKey}`);

const sub = arch.substrate;

// [§9] Presupuesto de substeps: permite simular segundos biológicos
// en un bench corto. NO cambia la ecuación, solo cuántos ticks se
// ejecutan por govern.
if (BUDGET > 0 && arch.clock) {
    arch.clock.maxSubstepsPerGovern = BUDGET;
    console.log(`[bench] NEURO_BENCH_BUDGET=${BUDGET} → maxSubstepsPerGovern=${BUDGET}`);
}

// ---- bucle de govern ----
const dtMs = 500;                     // 2 Hz de govern, como en producción
const t1 = Date.now();
for (let g = 0; g < GOVERNS; g++) {
    try {
        arch.govern({}, dtMs);
    } catch (e) {
        console.error('[bench] govern error:', e.message);
        break;
    }
}
const elapsed = Date.now() - t1;

// ---- métricas ----
const metrics = arch.metrics?.snapshot?.() || null;
const clock = arch.clock?.snapshot?.() || null;

console.log('\n=== RELOJ ===');
console.log(`tick=${clock?.tick} simTime=${clock?.simTimeMs}ms debt=${clock?.debtMs}ms ` +
    `saturated=${clock?.saturatedFraction} substeps=${clock?.lastSubsteps} ` +
    `droppedMs=${clock?.droppedMs}`);

console.log('\n=== MÉTRICAS (Hz reales, objetivo 1-5) ===');
if (metrics) {
    const keys = [
        'meanRateHz',
        'activeFraction100', 'activeFraction1000',
        'silentFraction', 'activeNull100', 'activeNull1000',
        'fano', 'fanoBinMs',
        'branchingRatio', 'branchingRaw', 'branchingLagMs', 'branchingNull',
        'branchingDecay', 'decayTauMs',
        'cvRate', 'kurtRate', 'rateShape',
        'windowMs', 'sampledAtMs',
    ];
    for (const k of keys) {
        if (metrics[k] === undefined) continue;
        const v = typeof metrics[k] === 'object' && metrics[k] !== null
            ? JSON.stringify(metrics[k])
            : metrics[k];
        console.log(`  ${k.padEnd(20)} ${v}`);
    }
} else {
    console.log('  (aún no calculadas — se necesitan ≥1000 ms simulados)');
}

// Tasa media en Hz derivada de activity (rateEMA = fracción por tick de 1 ms)
let _sum = 0, _n = 0, _max = 0, _maxName = '';
const _rates = [];
for (const [name, act] of sub.activity) {
    const hz = act.rateEMA * 1000;
    _sum += hz; _n++;
    _rates.push({ name, hz });
    if (hz > _max) { _max = hz; _maxName = name; }
}
console.log(`\n  tasa media (Hz) = ${(_sum / Math.max(1, _n)).toFixed(2)}  ·  max = ${_max.toFixed(1)} Hz (${_maxName})`);

console.log('\n=== CONDUCTANCIA ===');
const sm = sub.synapseModel;
if (sm) {
    const mc = sm.meanConductance(sub.nNeurons);
    console.log('medio:', JSON.stringify(mc));
    console.log('fracción activa sináptica:', sm.activeFraction(sub.nNeurons).toFixed(4));
    console.log('entregas:', sm.deliveries, '· saturaciones:', sm.saturations);
    console.log('entregas/receptor [AMPA,NMDA,GABAA,GABAB]:', sm.deliveriesByReceptor.join(', '));
    console.log('programadas:', sub._pendingScheduled, '· entregadas:', sub._pendingDelivered);
    console.log('E/I instantáneo:', (sm.conductanceBalance(sub.v, sub)).toFixed(4));
    console.log('E/I MEDIA TEMPORAL:', sm.timeAveragedBalance().toFixed(4), '(objetivo 0.6-0.8)');
    console.log('  g media temporal:', JSON.stringify(sm.timeAveragedConductance()));
    console.log('STP: enabled=', sm.stpEnabled, '· onSpike=', sm.stpSpikes,
        '· u medio=', mean(sm.uStp, sub.nNeurons).toFixed(4),
        '· x medio=', mean(sm.xStp, sub.nNeurons).toFixed(4));
}

console.log('\n=== PLASTICIDAD ===');
const pl = sub.plasticity?.snapshot?.();
if (pl) {
    console.log(`ltp=${pl.ltp} ltd=${pl.ltd} istdp=${pl.istdp} ` +
        `ratio_LTD/LTP=${(pl.ltd / Math.max(1, pl.ltp)).toFixed(2)} (conteo)`);
    console.log(`MAGNITUD: ltpMag=${(pl.ltpMag ?? 0).toFixed(4)} ` +
        `ltdMag=${(pl.ltdMag ?? 0).toFixed(4)} ` +
        `balanceMag=${pl.balanceMag} balanceCount=${pl.balanceCount} (objetivo ~1.05)`);
    console.log(`capHits ltp=${pl.ltpCapHits} ltd=${pl.ltdCapHits} meanTheta=${pl.meanTheta}`);
    console.log(`popMeanRate=${(sub.plasticity.popMeanRate ?? 0).toFixed(5)} ` +
        `· bcmFloor=${(sub.plasticity._bcmFloor ?? 0).toFixed(5)}`);
}

console.log('\n=== ENGRAMAS / CONSOLIDACIÓN ===');
if (sub.engramStore) {
    const e = sub.engramStore.snapshot();
    console.log(`capturados=${e.captured} replayed=${e.replayed} ` +
        `deltaMedio=${(e.consolidationDelta / Math.max(1, e.replayed) * 100).toFixed(2)}% ` +
        `bestDelta=${(e.bestDelta * 100).toFixed(2)}%`);
    console.log('recientes:', JSON.stringify(sub.engramStore.recent(3)));
    console.log(`colSleep=${sub._sleepModeActive} · queue=${sub.engramStore._replayQueue.length}` +
        ` · activeReplay=${sub.engramStore._activeReplay ? 'sí' : 'no'}`);
} else {
    console.log('  (sin engramStore)');
}

console.log('\n=== LFP ===');
if (sub.lfpRecorder?.last) {
    const l = sub.lfpRecorder.last;
    console.log(`dominant=${l.dominant} pac=${l.pac} pacNull=${l.pacNull} pacReal=${l.pacReal}`);
    console.log('bands:', JSON.stringify(l.bands));
    console.log('bandDensity:', JSON.stringify(l.bandDensity));
} else {
    console.log('  (sin LFP aún)');
}

console.log('\n=== TOP 8 POBLACIONES (Hz) ===');
_rates.sort((a, b) => b.hz - a.hz);
for (const a of _rates.slice(0, 8)) {
    console.log(`  ${a.name.padEnd(24)} ${a.hz.toFixed(2)} Hz`);
}

console.log('\n=== TIEMPO ===');
console.log(`governs=${GOVERNS} en ${elapsed} ms → ${(elapsed / GOVERNS).toFixed(1)} ms/govern`);
console.log(`tick total=${sub.tick} · simTime=${(sub.simTimeMs / 1000).toFixed(2)} s`);

process.exit(0);

function mean(arr, n) {
    if (!arr || n <= 0) return 0;
    let s = 0;
    const lim = Math.min(n, arr.length);
    for (let i = 0; i < lim; i++) s += arr[i];
    return s / lim;
}
