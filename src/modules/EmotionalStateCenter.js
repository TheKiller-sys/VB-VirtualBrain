// src/modules/EmotionalStateCenter.js
// Centro de Estado Emocional: conecta el sustrato del cerebro con el LLM 24/7.
//
// [PR-2 / T1.3] Puente al LLM corregido:
//   - exp.pain / exp.joy son Float32Array (NeuralSubstrate) → se usa
//     substrate.getAggregate() que devuelve { joy, pain, mood } escalares.
//   - substrate.health / sleepModeActive / resourcePressure NO existen en el
//     sustrato: viven en neuralArchitect.state, _sleepModeActive y
//     neuralArchitect.state.resourcePressure.
//   - getPromptBlock() nunca serializa TypedArrays.
// [PR-1 / T1.5] El watchdog ya no mata el proceso con process.exit(1).

import { systemCore } from '../core/SystemCore.js';

class EmotionalStateCenter {
    constructor() {
        this._lastState = null;
        this._lastUpdate = 0;
        this._intervalMs = 30000;
        this._timer = null;
        this._watchdogTimer = null;
        this._watchdogTimeoutMs = 120000;
        this._restarts = 0;
    }

    start() {
        if (this._timer) return;
        this._timer = setInterval(() => this._update(), this._intervalMs);
        this._watchdogTimer = setInterval(() => this._watchdog(), 60000);
        this._update();
        console.log('[EmotionalStateCenter] iniciado (cada 30s)');
    }

    stop() {
        if (this._timer) { clearInterval(this._timer); this._timer = null; }
        if (this._watchdogTimer) { clearInterval(this._watchdogTimer); this._watchdogTimer = null; }
    }

    _update() {
        try {
            const sc = systemCore;
            if (!sc) return;

            const arch = sc.neuralArchitect;
            const substrate = arch?.substrate;
            const agg = substrate?.getAggregate?.() || {};
            const ks = sc.modules?.get?.('ntKinetics')?.snapshot?.() || {};
            const syn = ks.synaptic || {};
            const bio = sc.modules?.get?.('biochemical')?.state || {};
            const selfCore = sc.selfCore;

            this._lastState = {
                at: Date.now(),
                // Química en nM (fuente única NTKinetics, PR-3)
                dopamina: syn.dopamina ?? null,
                serotonina: syn.serotonina ?? null,
                noradrenalina: syn.noradrenalina ?? null,
                gaba: syn.gaba ?? null,
                glutamato: syn.glutamato ?? null,
                acetilcolina: syn.acetilcolina ?? null,
                cortisol: bio.cortisol ?? null,
                oxitocina: bio.oxitocina ?? null,
                // Agregados escalares (NO los Float32Array experiencia)
                mood: Number.isFinite(agg.mood) ? agg.mood : 0,
                pain: Number.isFinite(agg.pain) ? agg.pain : 0,
                joy: Number.isFinite(agg.joy) ? agg.joy : 0,
                health: Number.isFinite(arch?.state?.health) ? arch.state.health : null,
                sleepMode: arch?._sleepModeActive === true,
                pressure: Number.isFinite(arch?.state?.resourcePressure?.pressure)
                    ? arch.state.resourcePressure.pressure : 0,
                pressureStatus: arch?.state?.resourcePressure?.status ?? 'unknown',
                selfMood: selfCore?.mood ?? 'unknown',
                dominantDrive: selfCore?.dominantDrive ?? 'unknown',
                modulesCount: sc.modules?.size ?? 0,
                modules: Array.from(sc.modules?.keys?.() || []),
            };
            this._lastUpdate = Date.now();
        } catch (e) {
            console.warn('[EmotionalStateCenter] _update error:', e.message);
        }
    }

    _watchdog() {
        if (this._lastUpdate && Date.now() - this._lastUpdate > this._watchdogTimeoutMs) {
            console.error('[EmotionalStateCenter] WATCHDOG: estado sin actualizar >2min → reinicio del centro');
            this._restarts++;
            try {
                systemCore.dispatchEvent('esc_watchdog_timeout', {
                    at: Date.now(),
                    restarts: this._restarts,
                });
            } catch (_) {}
            this._restart();
        }
    }

    /** Reinicio suave: limpia timers y re-arranca. Nunca mata el proceso. */
    _restart() {
        this.stop();
        this._lastUpdate = Date.now();
        this.start();
    }

    getPromptBlock() {
        const s = this._lastState;
        if (!s) return '[ESTADO INTERNO: no disponible]';

        // [T1.3] formateo defensivo: nunca volcar un TypedArray.
        const fmt = (v) => {
            if (typeof v === 'number') return Number.isFinite(v) ? v.toFixed(2) : 'n/d';
            if (v == null) return 'n/d';
            return String(v).slice(0, 24);
        };

        const lines = [
            '[ESTADO INTERNO ACTUAL DEL CEREBRO]',
            `Dopamina: ${fmt(s.dopamina)} nM · Serotonina: ${fmt(s.serotonina)} nM · Noradrenalina: ${fmt(s.noradrenalina)} nM`,
            `GABA: ${fmt(s.gaba)} nM · Glutamato: ${fmt(s.glutamato)} nM · Acetilcolina: ${fmt(s.acetilcolina)} nM`,
            `Cortisol: ${fmt(s.cortisol)} · Oxitocina: ${fmt(s.oxitocina)}`,
            `Mood: ${fmt(s.mood)} (dolor ${fmt(s.pain)}, alegría ${fmt(s.joy)})`,
            `Salud neural: ${fmt(s.health)} · Modo sueño: ${s.sleepMode ? 'ACTIVO (REM)' : 'inactivo'}`,
            `Presión de recursos: ${fmt(s.pressure)} (${s.pressureStatus})`,
            `Estado SelfCore: ${fmt(s.selfMood)} · Drive dominante: ${fmt(s.dominantDrive)}`,
            `Módulos activos (${s.modulesCount}): ${s.modules.slice(0, 20).join(', ')}${s.modules.length > 20 ? '...' : ''}`,
        ];

        return lines.join('\n');
    }

    getState() { return this._lastState; }
}

export const emotionalStateCenter = new EmotionalStateCenter();
export default emotionalStateCenter;
