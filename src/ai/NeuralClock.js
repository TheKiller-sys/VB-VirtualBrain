// src/ai/NeuralClock.js
// ============================================================
// CEREBRO DIGITAL — NEURAL CLOCK (F0 de la auditoría neurocientífica)
// ============================================================
// QUÉ ARREGLA
//
// Antes (verificado en NeuralArchitect.js:1358-1447):
//
//     let safeDtMs = dtMs;
//     if (safeDtMs < 10) safeDtMs = safeDtMs * 1000;   // heurístico de unidades
//     safeDtMs = clamp(20, 2000, safeDtMs);
//     const maxTicks = tuning('neural.maxTicksPerGovern')[scaleKey];  // 20
//     const rawTicks = Math.max(1, Math.round(safeDtMs / substrate.dt));
//     const ticks    = Math.min(maxTicks, rawTicks);   // ← SIN acumulador
//
// Con deltaTime ≈ 0.5 s el bucle pedía 500 ticks y se quedaba en 20.
// Resultado: **cada tick del sustrato representaba 25 ms simulados**,
// no 1 ms. Todo lo expresado en "ticks" estaba multiplicado por 25:
//
//     TAU_STDP_PRE/POST = 20 ticks   → 500 ms  (deberían ser 20 ms)
//     refractory[i]     = 2 ticks    →  50 ms  (debería ser  1-2 ms)
//     synDelay          = 1..20      →  25..500 ms
//     tick % 200 homeostasis         →  5 s
//     tick % 10 oscilaciones         → 250 ms  (4 Hz de muestreo)
//
// Y peor: al no haber acumulador, el número de ticks ejecutados por
// govern depende de cuántos ticks "quepan" → **la dinámica cambia con
// la carga de CPU**. La homeostasis no corre a una velocidad simulada
// estable, corre a la velocidad que el hardware permita.
//
// QUÉ HACE ESTE MÓDULO
//
// Separa tres conceptos que estaban mezclados:
//
//     elapsedMs  → tiempo REAL transcurrido entre dos govern()
//     stepMs     → tiempo BIOLÓGICO que representa un tick del sustrato
//     simTimeMs  → tiempo SIMULADO acumulado  (tick * stepMs)
//
// Regla de diseño: **el paso biológico es constante**. Si la CPU no
// alcanza, la dinámica NO se acelera: el sistema se atrasa y lo reporta
// en `debtMs`. Un sistema que cambia su física según la carga no es una
// simulación, es un artefacto.
//
// El acumulador además preserva el tiempo sobrante entre governs, de
// modo que no se pierden fracciones de ms.
// ============================================================

export class NeuralClock {
    /**
     * @param {object} opts
     * @param {number} [opts.stepMs=1]                  ms biológicos por tick del sustrato
     * @param {number} [opts.maxSubstepsPerGovern=20]    techo de ticks por govern (presupuesto de CPU)
     * @param {number} [opts.maxDebtMs=2000]             techo de deuda antes de descartar tiempo
     */
    constructor(opts = {}) {
        const stepMs = Number.isFinite(opts.stepMs) && opts.stepMs > 0 ? opts.stepMs : 1.0;
        const cap = Number.isFinite(opts.maxSubstepsPerGovern) && opts.maxSubstepsPerGovern > 0
            ? Math.floor(opts.maxSubstepsPerGovern)
            : 20;

        this.stepMs = stepMs;
        this.maxSubstepsPerGovern = cap;
        this.maxDebtMs = Number.isFinite(opts.maxDebtMs) ? opts.maxDebtMs : 2000;

        this.accMs = 0;        // tiempo real pendiente de simular
        this.tick = 0;        // ticks totales ejecutados (tiempo simulado / stepMs)
        this.droppedMs = 0;   // tiempo descartado por saturación sostenida
        this.lastSubsteps = 0;

        // salud del reloj
        this._governs = 0;
        this._governsSaturated = 0;
        this._secHeuristicHits = 0;   // cuántas veces llegó un dt en segundos
    }

    // ---------- tiempo simulado ----------
    get simTimeMs() { return this.tick * this.stepMs; }
    get simTimeSec() { return (this.tick * this.stepMs) / 1000; }
    get debtMs() { return this.accMs; }

    get saturatedFraction() {
        return this._governs > 0 ? this._governsSaturated / this._governs : 0;
    }

    /**
     * Consume tiempo real y devuelve cuántos subpasos hay que ejecutar.
     * Lo que no se ejecuta queda en `accMs` para el siguiente govern.
     *
     * @param {number} elapsedMs tiempo real desde el último govern
     * @returns {number} subpasos a ejecutar AHORA
     */
    advance(elapsedMs) {
        let dt = elapsedMs;

        // Compatibilidad: algunos llamadores pasan segundos.
        // Antes esto era `if (safeDtMs < 10) safeDtMs *= 1000` silencioso.
        // Lo mantenemos pero lo CONTAMOS, para que sea visible en snapshot().
        if (Number.isFinite(dt) && dt > 0 && dt < 10) {
            dt *= 1000;
            this._secHeuristicHits++;
        }
        if (!Number.isFinite(dt) || dt < 0) dt = 0;

        this.accMs += dt;

        // Techo de deuda: un GC pause de 5 s no debe generar 5000 substeps
        // de golpe en el siguiente govern. Descartamos el excedente y lo
        // reportamos — el tiempo simulado se atrasa, no explota.
        if (this.accMs > this.maxDebtMs) {
            this.droppedMs += this.accMs - this.maxDebtMs;
            this.accMs = this.maxDebtMs;
        }

        const want = Math.floor(this.accMs / this.stepMs);
        if (want <= 0) {
            this.lastSubsteps = 0;
            this._governs++;
            return 0;
        }

        const taken = Math.min(want, this.maxSubstepsPerGovern);
        this.accMs -= taken * this.stepMs;
        this.tick += taken;
        this.lastSubsteps = taken;

        this._governs++;
        if (taken < want) this._governsSaturated++;

        return taken;
    }

    // ---------- conversiones ----------
    /** ms → ticks (mínimo 1) */
    ticksForMs(ms) {
        const t = Math.round(ms / this.stepMs);
        return t < 1 ? 1 : t;
    }

    tickToMs(t) { return t * this.stepMs; }
    msToTick(ms) { return ms / this.stepMs; }

    /** ¿currentTick cae en un múltiplo de periodMs? (cadencia en ms, no en ticks) */
    onCadence(periodMs, currentTick = this.tick) {
        const p = this.ticksForMs(periodMs);
        return p > 0 && currentTick % p === 0;
    }

    /** tasa por tick (0-1) → Hz reales por neurona */
    rateToHz(ratePerTick) {
        return ratePerTick / (this.stepMs / 1000);
    }

    // ---------- diagnóstico ----------
    snapshot() {
        return {
            stepMs: this.stepMs,
            tick: this.tick,
            simTimeMs: this.simTimeMs,
            simTimeSec: this.simTimeSec,
            debtMs: this.debtMs,
            droppedMs: this.droppedMs,
            lastSubsteps: this.lastSubsteps,
            maxSubstepsPerGovern: this.maxSubstepsPerGovern,
            saturatedFraction: this.saturatedFraction,
            secHeuristicHits: this._secHeuristicHits,
        };
    }

    reset() {
        this.accMs = 0;
        this.tick = 0;
        this.droppedMs = 0;
        this.lastSubsteps = 0;
        this._governs = 0;
        this._governsSaturated = 0;
        this._secHeuristicHits = 0;
    }
}

export default NeuralClock;
