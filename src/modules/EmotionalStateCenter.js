// src/modules/EmotionalStateCenter.js
// Centro de Estado Emocional: conecta el sustrato del cerebro con el LLM 24/7.

import { systemCore } from '../core/SystemCore.js';

class EmotionalStateCenter {
    constructor() {
        this._lastState = null;
        this._lastUpdate = 0;
        this._intervalMs = 30000;
        this._timer = null;
        this._watchdogTimer = null;
        this._watchdogTimeoutMs = 120000;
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
            const substrate = sc.neuralArchitect?.substrate;
            const mods = substrate?.modulators || {};
            const exp = substrate?.experiential || {};
            const pressure = substrate?.resourcePressure || {};
            const selfCore = sc.selfCore;
            this._lastState = {
                at: Date.now(),
                dopamina: mods.dopamina ?? 0.5,
                serotonina: mods.serotonina ?? 0.5,
                noradrenalina: mods.noradrenalina ?? 0.5,
                cortisol: mods.cortisol ?? 0.5,
                oxitocina: mods.oxitocina ?? 0.5,
                gaba: mods.gaba ?? 0.5,
                glutamato: mods.glutamato ?? 0.5,
                mood: exp.mood ?? 0,
                pain: exp.pain ?? 0,
                joy: exp.joy ?? 0,
                health: substrate?.health ?? 0,
                sleepMode: substrate?.sleepModeActive ?? false,
                pressure: pressure.pressure ?? 0,
                pressureStatus: pressure.status ?? 'unknown',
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
            console.error('[EmotionalStateCenter] WATCHDOG: estado sin actualizar >2min, forzando reinicio');
            process.exit(1);
        }
    }

    getPromptBlock() {
        const s = this._lastState;
        if (!s) return '[ESTADO INTERNO: no disponible]';
        const fmt = (v) => (typeof v === 'number' ? v.toFixed(2) : String(v));
        return [
            '[ESTADO INTERNO ACTUAL DEL CEREBRO]',
            `Dopamina: ${fmt(s.dopamina)} · Serotonina: ${fmt(s.serotonina)} · Noradrenalina: ${fmt(s.noradrenalina)}`,
            `Cortisol: ${fmt(s.cortisol)} · Oxitocina: ${fmt(s.oxitocina)} · GABA: ${fmt(s.gaba)} · Glutamato: ${fmt(s.glutamato)}`,
            `Mood: ${fmt(s.mood)} (dolor ${fmt(s.pain)}, alegría ${fmt(s.joy)})`,
            `Salud neural: ${fmt(s.health)} · Modo sueño: ${s.sleepMode ? 'ACTIVO (REM)' : 'inactivo'}`,
            `Presión de recursos: ${fmt(s.pressure)} (${s.pressureStatus})`,
            `Estado SelfCore: ${s.selfMood} · Drive dominante: ${s.dominantDrive}`,
            `Módulos activos (${s.modulesCount}): ${s.modules.slice(0, 20).join(', ')}${s.modules.length > 20 ? '...' : ''}`,
        ].join('\n');
    }

    getState() { return this._lastState; }
}

export const emotionalStateCenter = new EmotionalStateCenter();
export default emotionalStateCenter;
