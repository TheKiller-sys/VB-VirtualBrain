// src/neural/Metabolism.js
// ============================================================
// CEREBRO DIGITAL — ENERGÍA Y ASTROCITOS (F7 del audit, parte 1)
// ============================================================
// QUÉ ARREGLA (hallazgo F13)
//
// El único límite del sistema era RAM/CPU (ResourceMonitor). En
// biología el coste energético (1 spike ≈ 10⁹ ATP, ≈ 20-30 % del
// presupuesto corporal) es lo que impone el sparse coding, y la
// astroglía controla la recaptación de glutamato, el spillover y la
// ganancia sináptica.
//
// QUÉ HACE
//
//  1. EnergyBudget: ATP que se gasta por spike y por evento sináptico
//     y se repone por descanso. Cuando cae por debajo del 20 % el
//     umbral de disparo sube (adaptación metabólica) — es lo que
//     fuerza a la red a ser dispersa sin inventar rescates.
//  2. Astrocyte: recaptación de glutamato compartida, spillover a
//     espacio extrasináptico y liberación de gliotransmisores
//     (ATP/D-serina) que modulan NMDA.
//
//     [PR-3 / T2.6] Unión con NTKinetics: el astrocito NO hereda de
//     NTKinetics. La concentración media de sus compartimentos (0..10
//     → ×10 = 0..100 nM) se empuja a NTKinetics.setConcentration(
//     'glutamato', v) desde NeuralSubstrate, y SOLO con el flag
//     chemistry.astrocyteSync activo. Con el flag apagado la unión
//     no existe y la química no se toca.
// ============================================================

// [CALIBRADO] Unidades NORMALIZADAS POR NEURONA.
// La primera versión usaba el acumulado total de entregas
// (8.6M) como gasto por tick → ATP a −100.000 en un tick →
// boost de 100 mV/ms → la red se apagaba (medido: 0.00 Hz).
//
// Referencia: en régimen de 3 Hz, spikes/nNeurona/ms = 0.003.
// Se elige K para que ese régimen sea estacionario (gasto = reposición).
const ATP_K_SPIKE = 16.7;        // 0.003 × 16.7 = 0.05 = reposición
const ATP_K_SYNAPSE = 0.002;     // coste sináptico (fracción del de spikes)
const ATP_REPLEN_PER_MS = 0.05;
const ATP_CAP = 1000;
const ATP_LOW = 0.2;             // fracción por debajo de la cual hay adaptación
const METABOLIC_MAX_BOOST = 4.0; // mV/ms — comparable al umbral Izhikevich (~4)

export class EnergyBudget {
    constructor(opts = {}) {
        this.capacity = opts.capacity || ATP_CAP;
        this.atp = this.capacity;
        this.consumed = 0;
        this.replenished = 0;
        this.metabolicThresholdBoost = 0;
        this.ticks = 0;
    }

    /**
     * Consume ATP por la actividad del tick y repone por descanso.
     *
     * @param {number} spikes            spikes de ESTE tick
     * @param {number} nNeurons          para normalizar (importante)
     * @param {number} synapticEvents    entregas de ESTE tick (delta, no acumulado)
     * @param {number} dtMs
     * @returns {number} boost adaptativo (mV/ms) a restar del umbral
     */
    tick(spikes, nNeurons, synapticEvents = 0, dtMs = 1) {
        this.ticks++;
        const n = nNeurons > 0 ? nNeurons : 1;

        const ratePerNeuron = spikes / n;
        const synPerNeuron = synapticEvents / n;

        const spent = (ratePerNeuron * ATP_K_SPIKE + synPerNeuron * ATP_K_SYNAPSE) * dtMs;
        this.atp -= spent;
        this.consumed += spent;

        // reposición basal
        const replen = ATP_REPLEN_PER_MS * dtMs;
        this.atp = Math.min(this.capacity, this.atp + replen);
        this.replenished += replen;

        if (this.atp < 0) this.atp = 0;

        // adaptación metabólica: si cae por debajo del 20 % sube el umbral.
        // ACOTADA: sin tope, un boost de 100 mV/ms apagaba la red.
        const frac = this.atp / this.capacity;
        this.metabolicThresholdBoost = frac < ATP_LOW
            ? Math.min(METABOLIC_MAX_BOOST, (ATP_LOW - frac) * 20)
            : 0;
        return this.metabolicThresholdBoost;
    }

    get fraction() { return this.atp / this.capacity; }

    snapshot() {
        return {
            atp: +this.atp.toFixed(2),
            fraction: +this.fraction.toFixed(3),
            consumed: +this.consumed.toFixed(1),
            metabolicBoost: +this.metabolicThresholdBoost.toFixed(2),
        };
    }

    reset() {
        this.atp = this.capacity;
        this.consumed = 0;
        this.replenished = 0;
        this.metabolicThresholdBoost = 0;
        this.ticks = 0;
    }
}

export class Astrocyte {
    /**
     * Compartimentos de glutamato extrasináptico. Se modela el
     * volumen por región (escálamo espacial).
     */
    constructor(opts = {}) {
        this.uptakeRate = opts.uptakeRate || 0.15;       // recaptación por ms
        this.spilloverRate = opts.spilloverRate || 0.05; // salto a extrasináptico
        this.compartments = new Map();                   // región → [glut]
        this.gliaRelease = 0;                            // gliotransmisor (0..1)
    }

    /** Registra una liberación de glutamato en la región. */
    release(region, amount) {
        let c = this.compartments.get(region);
        if (c === undefined) { c = 0; this.compartments.set(region, 0); }
        c += amount;
        if (c > 10) c = 10;
        this.compartments.set(region, c);
    }

    /** Avanza la recaptación y devuelve el spillover total. */
    step(dtMs = 1) {
        let spill = 0;
        for (const [region, c] of this.compartments) {
            const uptake = c * this.uptakeRate * dtMs;
            const next = Math.max(0, c - uptake);
            spill += c * this.spilloverRate * dtMs;
            this.compartments.set(region, next);
        }
        // gliotransmisor proporcional al spillover
        this.gliaRelease = Math.min(1, this.gliaRelease * 0.98 + spill * 0.02);
        return spill;
    }

    /** Modulación NMDA por D-serina glial (0..1 → factor). */
    nmdaModulation() {
        return 1 + this.gliaRelease * 0.5;
    }

    snapshot() {
        const out = {};
        for (const [k, v] of this.compartments) out[k] = +v.toFixed(3);
        return { compartments: out, gliaRelease: +this.gliaRelease.toFixed(3) };
    }

    reset() {
        this.compartments.clear();
        this.gliaRelease = 0;
    }
}

export default EnergyBudget;
