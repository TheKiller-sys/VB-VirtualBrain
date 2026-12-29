// src/neural/EngramStore.js
// ============================================================
// CEREBRO DIGITAL — ENGRAMAS Y REPLAY SWR (F6 del audit)
// ============================================================
// QUÉ ARREGLA (hallazgo F8 del audit)
//
// El "replay" anterior (BiographicalReplayer, NeuralArchitect):
//   · el ensamblado se construía por HASH del texto:
//         hash + i*7919 % count
//     → dos recuerdos distintos colisionan y no hay engrama aprendido;
//   · replay() ponía v = 30 en las neuronas del hash y sumaba ruido:
//     no propagaba por sinapsis potenciadas, no había compresión
//     temporal;
//   · en sueño profundo y REM se inyectaba EL MISMO patrón;
//   · nunca se medía si el replay mejoró la retención.
//
// QUÉ HACE
//
//  1. CAPTURA REAL: un engrama son las neuronas CA3/CA1 que
//     EFECTIVAMENTE dispararon durante una ventana de codificación.
//     No hay hash: es el patrón de disparo observado.
//  2. SWR (sharp-wave ripple): evento de 150-250 Hz, 30-100 ms, con
//     la secuencia COMPRIMIDA ~15×. Se despolariza CA3 en el orden
//     original; la transferencia CA3→CA1 ocurre por las sinapsis
//     reales (no por inyección directa).
//  3. CONSOLIDACIÓN MEDIBLE: se mide el peso medio CA3→CA1 del
//     engrama ANTES y DESPUÉS. Criterio de aceptación del audit:
//     tras N SWRs el peso medio debe subir ≥ 15 %.
// ============================================================

const COMPRESSION = 0.07;        // el replay corre ~14× más rápido
const SWR_DURATION_MS = 80;      // duración del evento
const MAX_ENGRAMS = 64;
const ENGRAM_MIN_NEURONS = 8;

export class EngramStore {
    /**
     * @param {object} opts
     * @param {number} [opts.maxEngrams=64]
     * @param {number} [opts.compression=0.07]
     */
    constructor(opts = {}) {
        this.maxEngrams = opts.maxEngrams || MAX_ENGRAMS;
        this.compression = opts.compression || COMPRESSION;

        /** @type {Array<object>} */
        this.engrams = [];
        this._replayQueue = [];
        this._activeReplay = null;

        this.stats = {
            captured: 0,
            replayed: 0,
            consolidationDelta: 0,
            lastDelta: 0,
            bestDelta: 0,
        };
    }

    /**
     * Captura un engrama a partir de los spikes observados en una
     * ventana. `spikesByPop` = { hippocampus_ca3: [...idx], hippocampus_ca1: [...] }
     *
     * @param {object} spikesByPop
     * @param {number} simTimeMs
     * @param {object} [meta]
     * @returns {object|null}
     */
    capture(spikesByPop, simTimeMs, meta = {}) {
        const ca3 = Array.from(new Set(spikesByPop.hippocampus_ca3 || []));
        const ca1 = Array.from(new Set(spikesByPop.hippocampus_ca1 || []));

        if (ca3.length < ENGRAM_MIN_NEURONS && ca1.length < ENGRAM_MIN_NEURONS) {
            return null;
        }

        const engram = {
            id: this.engrams.length + 1,
            ca3,
            ca1,
            capturedAtMs: simTimeMs,
            // ventana de codificación (ms) → la usa scheduleReplay para
            // comprimir la secuencia por COMPRESSION.
            windowMs: meta.windowMs || 500,
            meta,
            replays: 0,
            weightBefore: null,
            weightAfter: null,
            delta: 0,
        };

        this.engrams.push(engram);
        if (this.engrams.length > this.maxEngrams) this.engrams.shift();
        this.stats.captured++;
        return engram;
    }

    /**
     * Programa un SWR sobre el engrama dado (o el más reciente).
     * El orden de la secuencia CA3 se replica comprimido.
     */
    scheduleReplay(engram = null) {
        const e = engram || this.engrams[this.engrams.length - 1];
        if (!e || e.ca3.length === 0) return null;

        // [§6-NEW P0] La compresión NO puede multiplicar el paso original.
        // Con windowMs=500 y 484 neuronas: origStep = 1.033 ms, y
        // Math.max(1, round(1.033*0.07)) = 1 → totalMs = 484 ms ≈ el
        // mismo windowMs → factor real 1.03× (no 14×). Y el replay
        // quedaba a 1.0 spikes/ms, POR DEBAJO de la actividad basal
        // (1200 neuronas a 1.17 Hz = 1.40 spikes/ms), así que CA1 no
        // recibía ni la entrada de fondo y su rateEMA caía a 0.
        //
        // Biología: el SWR NO comprime repartiendo eventos uniformes.
        // Tiene dos componentes:
        //   · SHARP WAVE: despolarización síncrona de CA3 (todos juntos)
        //   · RIPPLE: 150-250 Hz oscilando mientras la secuencia pasa
        // Aquí: los primeros `sharpFraction` de la secuencia disparan
        // SÍNCRONOS en t=0 (la sharp wave), y el resto a ~200 Hz reales
        // (rippleStepMs = 5 ms). Los receptores con delay 1-31 ms
        // convierten eso en una ventana de integración de ~35 ms en CA1.
        const n = Math.max(1, e.ca3.length);
        const sharpFraction = Number(process.env.NEURO_SWR_SHARP ?? 0.9);
        const rippleStepMs = Number(process.env.NEURO_SWR_STEP_MS ?? 5);
        const sharpN = Math.max(1, Math.min(n, Math.round(n * sharpFraction)));

        const schedule = [];
        for (let i = 0; i < sharpN; i++) {
            schedule.push({ neuron: e.ca3[i], atOffsetMs: 0 });
        }
        for (let i = sharpN; i < n; i++) {
            schedule.push({
                neuron: e.ca3[i],
                atOffsetMs: 1 + (i - sharpN) * rippleStepMs,
            });
        }
        const durationMs = 1 + (n - sharpN) * rippleStepMs;

        this._replayQueue.push({
            engram: e,
            schedule,
            startedAt: null,
            durationMs,
            sharpN,
        });
        return {
            engramId: e.id,
            events: schedule.length,
            sharpN,
            durationMs,
        };
    }

    /**
     * Avanza el replay SWR. Llamar por tick con el tiempo simulado.
     * Devuelve las neuronas a despolarizar ESTE tick (o null).
     *
     * @param {number} simTimeMs
     * @returns {Array<number>|null}
     */
    step(simTimeMs) {
        if (!this._activeReplay && this._replayQueue.length > 0) {
            this._activeReplay = this._replayQueue.shift();
            this._activeReplay.startedAt = simTimeMs;
        }
        if (!this._activeReplay) return null;

        const r = this._activeReplay;
        const elapsed = simTimeMs - r.startedAt;

        // emitir las neuronas cuyo offset ha vencido
        const due = [];
        while (r.schedule.length > 0 && r.schedule[0].atOffsetMs <= elapsed) {
            due.push(r.schedule.shift().neuron);
        }

        if (r.schedule.length === 0 && due.length === 0) {
            // replay terminado: desencolar y marcar para medición
            r.engram.replays++;
            this.stats.replayed++;
            this._activeReplay = null;
            this._justFinished = r.engram;
            return null;
        }
        return due.length > 0 ? due : null;
    }

    /**
     * Devuelve (y limpia) el engrama cuyo SWR acaba de terminar.
     * Es lo que permite medir la consolidación de verdad: el sustrato
     * llama a esto tras step() y, si hay engrama, ejecuta
     * endConsolidation() con el peso actual.
     */
    takeFinished() {
        const e = this._justFinished;
        this._justFinished = null;
        return e;
    }

    /**
     * Mide el peso medio CA3→CA1 del engrama. Se llama antes y después
     * de un bloque de SWRs para cuantificar la consolidación.
     *
     * @param {object} substrate
     * @param {object} engram
     * @returns {number} peso medio
     */
    measureWeight(substrate, engram) {
        if (!engram || !substrate || !substrate.synByDst) return 0;

        const ca3Set = new Set(engram.ca3);
        const ca1Set = new Set(engram.ca1);

        let sum = 0, count = 0;

        for (const ca1 of engram.ca1) {
            const eff = substrate.synByDst.get(ca1);
            if (!eff) continue;
            for (let i = 0; i < eff.length; i++) {
                const k = eff[i];
                const src = substrate.synSrc[k];
                if (ca3Set.has(src)) {
                    sum += Math.abs(substrate.synWeight[k]);
                    count++;
                }
            }
        }
        return count > 0 ? sum / count : 0;
    }

    /**
     * Ciclo completo de consolidación: mide antes, programa N SWRs,
     * y (cuando se llama tras reejecutar) mide después.
     */
    beginConsolidation(substrate, engram, nSWR = 5) {
        const before = this.measureWeight(substrate, engram);
        engram.weightBefore = before;
        for (let i = 0; i < nSWR; i++) this.scheduleReplay(engram);
        return before;
    }

    endConsolidation(substrate, engram) {
        const after = this.measureWeight(substrate, engram);
        engram.weightAfter = after;
        const before = engram.weightBefore || 0.0001;
        const delta = (after - before) / before;
        engram.delta = delta;
        this.stats.lastDelta = delta;
        if (delta > this.stats.bestDelta) this.stats.bestDelta = delta;
        this.stats.consolidationDelta += delta;
        return { before, after, delta };
    }

    /** Engramas recientes. */
    recent(limit = 5) {
        return this.engrams.slice(-limit).map(e => ({
            id: e.id,
            ca3: e.ca3.length,
            ca1: e.ca1.length,
            replays: e.replays,
            delta: +e.delta.toFixed(3),
            capturedAtMs: e.capturedAtMs,
        }));
    }

    snapshot() {
        return { ...this.stats, count: this.engrams.length };
    }

    reset() {
        this.engrams = [];
        this._replayQueue = [];
        this._activeReplay = null;
        this.stats = { captured: 0, replayed: 0, consolidationDelta: 0, lastDelta: 0, bestDelta: 0 };
    }
}

export default EngramStore;
