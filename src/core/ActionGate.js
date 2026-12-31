// src/core/ActionGate.js
// [PR-10 / T9.2] Gate ÚNICO de acción autónoma.
//
// Sustituye los 4 gates dispersos (AutonomyModule, VolitionEngine, InternalAI,
// InitiativeSystem cada uno con su criterio) por una sola puerta auditable.
//
// INVARIANTE QUE NO SE TOCA: toda tool con write:true es autonomous:false.
// La escritura sigue exigiendo confirmación por HTTP (_confirmed en
// APIControlCenter) — este gate NO abre esa puerta.

import { systemCore } from './SystemCore.js';
import { TOOL_INTENTS, isAutonomous } from '../config/toolIntents.js';

export class ActionGate {
    constructor() {
        this._cooldowns = new Map();   // tool → ts
        this._dupes = new Map();       // intentHash → ts
        this._stats = {
            allowed: 0,
            denied: 0,
            byReason: {},
            lastDecision: null,
        };
        this.cooldownMs = 15000;
        this.dupeWindowMs = 60000;
    }

    _deny(reason, toolName) {
        this._stats.denied++;
        this._stats.byReason[reason] = (this._stats.byReason[reason] || 0) + 1;
        this._stats.lastDecision = { at: Date.now(), toolName, ok: false, reason };
        return { ok: false, reason };
    }

    /**
     * ¿Puede ejecutarse esta tool de forma autónoma?
     * @param {{toolName:string, cost?:number, intentHash?:string}} req
     */
    canExecute(req = {}) {
        const { toolName, intentHash } = req;

        // 1) Sólo lectura autónoma
        if (!TOOL_INTENTS[toolName]) return this._deny('unknown_tool', toolName);
        if (!isAutonomous(toolName)) return this._deny('not_autonomous', toolName);

        const now = Date.now();

        // 2) Anti-duplicado por intención PRIMERO: la ventana de duplicado
        // (60 s) es mayor que el cooldown (15 s), así que si se comprueba el
        // cooldown antes, el motivo 'duplicate' es inalcanzable.
        if (intentHash) {
            const prev = this._dupes.get(intentHash) ?? 0;
            if (now - prev < this.dupeWindowMs) return this._deny('duplicate', intentHash);
        }

        // 3) Cooldown por tool
        const last = this._cooldowns.get(toolName) ?? 0;
        if (now - last < this.cooldownMs) return this._deny('cooldown', toolName);

        // 4) ATP (metabolismo)
        try {
            const met = systemCore.modules?.get?.('metabolism');
            if (met?.canAfford) {
                const cost = Number.isFinite(req.cost) ? req.cost : 1;
                if (!met.canAfford(cost)) return this._deny('no_atp', toolName);
            }
        } catch (_) {}

        // 5) Veto del sistema de rechazo
        try {
            const refusal = systemCore.modules?.get?.('refusal');
            if (refusal?.vetoes && refusal.vetoes(toolName)) {
                return this._deny('refusal', toolName);
            }
        } catch (_) {}

        // 6) Coherencia
        try {
            const cp = systemCore.modules?.get?.('coherencePressure');
            const lvl = cp?.getState?.()?.pressureLevel ?? cp?.pressureLevel ?? 0;
            if (Number.isFinite(lvl) && lvl > 0.85) return this._deny('incoherent', toolName);
        } catch (_) {}

        // Permitido
        this._cooldowns.set(toolName, now);
        if (intentHash) this._dupes.set(intentHash, now);
        this._stats.allowed++;
        this._stats.lastDecision = { at: now, toolName, ok: true, reason: 'ok' };
        return { ok: true, reason: 'ok' };
    }

    getState() {
        return {
            ...this._stats,
            byReason: { ...this._stats.byReason },
            lastDecision: this._stats.lastDecision,
        };
    }

    reset() {
        this._cooldowns.clear();
        this._dupes.clear();
    }
}

export const actionGate = new ActionGate();
export default actionGate;
