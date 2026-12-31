// src/core/ActionRouter.js
// [PR-10 / T9.3] Cierra el lazo razonamiento → acción.
//
// Antes: 3 productos de razonamiento (deliberate().conclusion, pensamiento de
// ThoughtPipeline, plan de PlanExecutor) y NINGUNO con arista a
// apiControlCenter. PlanExecutor.js → 0 referencias a tool. La autonomía era
// conversacional, no instrumental.
//
// Aquí: el ÚNICO consumidor de los 3 productos, que los convierte en
//   TOOL_INTENTS → SlotFiller → ActionGate → toolDispatcher.tryDispatch
//   → ActionLedger (autoría) → CoherencePressure (coherencia)
//   → MemorySystem (consecuencia)

import { systemCore } from './SystemCore.js';
import { actionGate } from './ActionGate.js';
import { TOOL_INTENTS, toolForDrive, extractSlots } from '../config/toolIntents.js';
import { fillSlots } from './tools/SlotFiller.js';

export class ActionRouter {
    constructor() {
        this._stats = {
            routed: 0,
            dispatched: 0,
            succeeded: 0,
            denied: 0,
            bySource: {},
            lastRoute: null,
        };
    }

    _hash(s) {
        let h = 0;
        const str = String(s ?? '');
        for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
        return String(h);
    }

    /**
     * Punto de entrada único.
     * @param {{source:string, toolName?:string, text?:string, drive?:string,
     *          args?:object, sessionId?:string}} req
     */
    async route(req = {}) {
        const { source = 'unknown', text = '', drive = null, sessionId = null } = req;
        let toolName = req.toolName || null;

        // Si no hay tool explícita, se deriva del deseo/drive (T9.5: ya no hay
        // plantillas de texto tipo "Quiero buscar algo interesante").
        if (!toolName && drive) toolName = toolForDrive(drive);
        if (!toolName) {
            this._stats.lastRoute = { at: Date.now(), source, ok: false, reason: 'no_tool' };
            return { used: false, reason: 'no_tool' };
        }
        if (!TOOL_INTENTS[toolName]) {
            this._stats.lastRoute = { at: Date.now(), source, toolName, ok: false, reason: 'unknown_tool' };
            return { used: false, reason: 'unknown_tool', toolName };
        }

        // 1) Gate único
        const intentHash = this._hash(`${source}|${toolName}|${text}`);
        const gate = actionGate.canExecute({ toolName, intentHash });
        if (!gate.ok) {
            this._stats.denied++;
            this._stats.lastRoute = { at: Date.now(), source, toolName, ok: false, reason: gate.reason };
            return { used: false, reason: gate.reason, toolName };
        }

        // 2) Rellenar slots (honesto: si faltan obligatorios, se pide clarificación)
        let args = req.args || null;
        if (!args) {
            const filled = fillSlots(toolName, text, req.analysis || null);
            if (!filled.ok) {
                this._stats.lastRoute = { at: Date.now(), source, toolName, ok: false, reason: 'clarification' };
                return {
                    used: false,
                    reason: 'clarification',
                    needClarification: filled.needClarification,
                    toolName,
                };
            }
            args = filled.args;
        }

        // 3) Despachar
        this._stats.routed++;
        this._stats.bySource[source] = (this._stats.bySource[source] || 0) + 1;

        const dispatcher = systemCore.modules?.get?.('toolDispatcher');
        if (typeof dispatcher?.tryDispatch !== 'function') {
            this._stats.lastRoute = { at: Date.now(), source, toolName, ok: false, reason: 'no_dispatcher' };
            return { used: false, reason: 'no_dispatcher', toolName };
        }

        let result;
        try {
            result = await dispatcher.tryDispatch(text || await this._textForArgs(toolName, args), {
                toolHints: [toolName],
                intent: source,
            }, { sessionId });
        } catch (err) {
            this._stats.lastRoute = { at: Date.now(), source, toolName, ok: false, reason: 'throw', error: err.message };
            return { used: false, reason: 'throw', error: err.message, toolName };
        }

        this._stats.dispatched++;
        if (result?.ok) this._stats.succeeded++;

        // 4) Consecuencia: ledger + coherencia + memoria
        this._recordConsequence({ source, toolName, args, result });

        this._stats.lastRoute = {
            at: Date.now(), source, toolName, ok: !!result?.ok,
            reason: result?.ok ? 'ok' : (result?.reason || 'failed'),
        };
        return result;
    }

    async _textForArgs(toolName, args) {
        // el dispatcher necesita texto para el fallback de slots
        try {
            return Object.values(args || {}).filter(v => typeof v === 'string').join(' ');
        } catch (_) { return ''; }
    }

    _recordConsequence({ source, toolName, args, result }) {
        try {
            const ledger = systemCore.modules?.get?.('actionLedger');
            ledger?.record?.({
                actor: 'actionRouter',
                action: toolName,
                source,
                args,
                ok: !!result?.ok,
                at: Date.now(),
            });
        } catch (_) {}
        try {
            systemCore.dispatchEvent('action_routed', {
                source, toolName, ok: !!result?.ok, at: Date.now(),
            });
        } catch (_) {}
    }

    getState() {
        return {
            ...this._stats,
            bySource: { ...this._stats.bySource },
            lastRoute: this._stats.lastRoute,
            gate: actionGate.getState(),
        };
    }
}

export const actionRouter = new ActionRouter();
export default actionRouter;
