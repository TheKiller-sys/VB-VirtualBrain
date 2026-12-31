// scripts/lib/boot-headless.mjs
// [PR-6 / T5.2] Boot headless REAL: los módulos se auto-registran por efecto de
// import (BiochemicalSystem.js:1866, CognitiveSystem.js:3395, EmotionalSystem.js:1807,
// MotivationSystem.js:2684, MotorSystem.js:1294, MemorySystem.js:2143,
// CoherencePressure.js:1056). Sin estos imports, `systemCore.modules` está vacío y
// `_applyNeuralFeedback` no tiene a quién aplicar → los tests daban "n/d".
//
// ORDEN OBLIGATORIO: systemCore primero (rompe el ciclo de imports).

import { systemCore } from '../../src/core/SystemCore.js';

import '../../src/modules/EmotionalSystem.js';
import '../../src/modules/CognitiveSystem.js';
import '../../src/modules/BiochemicalSystem.js';
import '../../src/modules/MotivationSystem.js';
import '../../src/modules/MotorSystem.js';
import '../../src/modules/MemorySystem.js';
import '../../src/modules/CoherencePressure.js';
import '../../src/modules/PersonalitySystem.js';

import { NeuralArchitect } from '../../src/ai/NeuralArchitect.js';

export { systemCore };

/**
 * Crea un NeuralArchitect listo para medir: inicializa, pasa el warmup real
 * (Date.now) y asienta la red.
 * @param {object} [opts]
 * @param {boolean} [opts.settle=true]  asentar la red tras el warmup
 * @param {number}  [opts.settleGoverns=10]
 */
export function bootNeural(opts = {}) {
    const { settle = true, settleGoverns = 10, initModules = true } = opts;

    // Los módulos se auto-registran al importarse pero su `state` nace VACÍO:
    // lo llena initialize(). Sin esto, la auditoría de claves (T0.2) reporta
    // todas las claves como inexistentes (falso positivo masivo).
    if (initModules) {
        for (const [name, mod] of systemCore.modules) {
            if (typeof mod?.initialize === 'function' && !mod._bcInitialized) {
                try { mod.initialize(); } catch (_) { /* módulo sin init tolerante */ }
                mod._bcInitialized = true;
            }
        }
    }

    const arch = new NeuralArchitect();
    arch.initialize({});
    if (arch.clock) arch.clock.maxSubstepsPerGovern = 100;
    // SystemCore._applyNeuralFeedback lee this.neuralArchitect. En producción
    // lo inyecta server.js; en headless hay que engancharlo aquí.
    systemCore.neuralArchitect = arch;

    while (Date.now() < (arch._warmupUntil || 0)) arch.govern({}, 500);
    if (settle) for (let g = 0; g < settleGoverns; g++) arch.govern({}, 500);

    return arch;
}

/** Fuerza un ciclo de feedback neural (ignora el throttle de intervalo). */
export function forceFeedback() {
    systemCore._lastNeuralFeedbackAt = 0;
    try { systemCore._applyNeuralFeedback({}, {}); } catch (e) {
        return { error: e.message };
    }
    return systemCore._lastFeedbackStats || null;
}

/** Lee el estado de un módulo registrado. */
export function modState(name) {
    return systemCore.modules.get(name)?.state || null;
}
