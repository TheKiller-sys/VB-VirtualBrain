// src/modules/DesireSystem.js
// V1.0 — Sistema de deseos neurocientíficamente inspirado
//
// Basado en:
//   · Berridge (wanting vs liking)
//   · Schultz (dopamina fásica, RPE)
//   · Rolls (valor subjetivo en OFC)
//   · Habénula (freno del deseo)
//   · Adolphs (valor emocional en amígdala)
//
// Cada deseo tiene:
//   · target (qué se desea)
//   · value (valor subjetivo, 0-1)
//   · probability (probabilidad percibida, 0-1)
//   · urgency (urgencia temporal, 0-1)
//   · strength (deseo actual = value × probability × urgency)
//   · status ('active' | 'satisfied' | 'frustrated' | 'habituated' | 'extinguished')
//   · history (historial de intentos, éxito/fracaso)

const DESIRE_TYPES = {
    SURVIVAL:     { label: 'supervivencia', baseValue: 0.9, baseUrgency: 0.9 },
    SOCIAL:       { label: 'social',        baseValue: 0.6, baseUrgency: 0.5 },
    CURIOSITY:    { label: 'curiosidad',    baseValue: 0.5, baseUrgency: 0.3 },
    CREATION:     { label: 'creación',      baseValue: 0.7, baseUrgency: 0.4 },
    UNDERSTANDING:{ label: 'comprensión',   baseValue: 0.8, baseUrgency: 0.5 },
    AUTONOMY:     { label: 'autonomía',     baseValue: 0.7, baseUrgency: 0.6 },
    RECOGNITION:  { label: 'reconocimiento',baseValue: 0.5, baseUrgency: 0.3 },
    PLAY:         { label: 'juego',         baseValue: 0.4, baseUrgency: 0.2 },
    MEANING:      { label: 'significado',   baseValue: 0.9, baseUrgency: 0.7 },
    // [FIX] Drives adicionales de motivation
    SEGURIDAD:     { label: 'seguridad',     baseValue: 0.9, baseUrgency: 0.9 },
    LOGRO:         { label: 'logro',         baseValue: 0.7, baseUrgency: 0.6 },
    CONFORT:       { label: 'confort',       baseValue: 0.4, baseUrgency: 0.3 },
    COMPETENCIA:   { label: 'competencia',   baseValue: 0.6, baseUrgency: 0.5 },
    RECONOCIMIENTO:{ label: 'reconocimiento',baseValue: 0.5, baseUrgency: 0.3 },
    ESTATUS:       { label: 'estatus',       baseValue: 0.5, baseUrgency: 0.4 },
    CONTRIBUCION:  { label: 'contribucion',  baseValue: 0.7, baseUrgency: 0.4 },
};

const DESIRE_STATUS = {
    ACTIVE: 'active',
    SATISFIED: 'satisfied',
    FRUSTRATED: 'frustrated',
    HABITUATED: 'habituated',
    EXTINGUISHED: 'extinguished',
};

const MAX_DESIRES = 50;
const MAX_DESIRE_AGE_MS = 30 * 60 * 1000;
const HABITUATION_THRESHOLD = 3;
const FRUSTRATION_BOOST = 1.3;
const SATISFACTION_DECAY = 0.7;
const HABITUATION_DECAY = 0.5;

export class DesireSystem {
    constructor() {
        this.desires = new Map();
        this.activeDesireId = null;
        this.dopamine = 0.5;
        this.serotonin = 0.5;
        this.history = [];
        this.metrics = {
            totalDesires: 0,
            activeDesires: 0,
            satisfied: 0,
            frustrated: 0,
            habituated: 0,
            extinguished: 0,
            satisfactions: 0,
            frustrations: 0,
            cycles: 0,
            lastDesireAt: 0,
        };
    }

    initialize() {
        console.log('🎯 DesireSystem activo (neurociencia real)');
    }

    update(input, deltaTime) {
        this.metrics.cycles++;
        this._generateDesires(input);
        this._updateDesires(deltaTime);
        this._compete();
        this._decay();
        this._updateNeuromodulators();
        this._updateActiveDesire();
    }

    // ============================================================
    // 1. GENERAR DESEOS
    // ============================================================
    _generateDesires(input) {
        const modules = input || {};  // [FIX] input tiene cada módulo como key directa (collectSystemInput)

        // 1.1. Desde Motivación (drives)
        const motivation = modules.motivation || {};
        const drives = motivation.drives || {};
        // Encontrar el drive dominante (el de mayor valor)
        let drive = null;
        let maxValue = 0;
        for (const [k, v] of Object.entries(drives)) {
            if (v > maxValue) {
                maxValue = v;
                drive = k;
            }
        }
        if (drive && DESIRE_TYPES[drive.toUpperCase()]) {
            const type = DESIRE_TYPES[drive.toUpperCase()];
            this._createDesire({
                type: drive.toUpperCase(),
                target: `satisfacer ${drive}`,
                value: Math.min(1, maxValue),
                probability: 0.5,
                urgency: type.baseUrgency,
                source: 'motivation',
            });
        }

        // 1.2. Desde Curiosidad
        const curiosity = modules.curiosityEngine || {};
        if (curiosity.level > 0.5) {
            this._createDesire({
                type: 'CURIOSITY',
                target: 'explorar algo nuevo',
                value: curiosity.level,
                probability: 0.7,
                urgency: 0.4,
                source: 'curiosity',
            });
        }

        // 1.3. Desde Iniciativa
        const initiative = modules.initiative || {};
        if (initiative.urge > 0.5) {
            this._createDesire({
                type: 'SOCIAL',
                target: 'hablar con el usuario',
                value: initiative.urge,
                probability: 0.8,
                urgency: 0.6,
                source: 'initiative',
            });
        }

        // 1.4. Desde Stakes
        const stakes = modules.stakes || {};
        if (stakes.globalPressure > 0.5) {
            this._createDesire({
                type: 'SURVIVAL',
                target: 'proteger lo que importa',
                value: stakes.globalPressure,
                probability: 0.6,
                urgency: 0.8,
                source: 'stakes',
            });
        }

        // 1.5. Desde SelfCore
        const selfcore = modules.selfcore || {};
        if (selfcore.selfIntensity > 0.7 && selfcore.selfAwareness > 0.5) {
            this._createDesire({
                type: 'UNDERSTANDING',
                target: 'entenderme mejor',
                value: selfcore.selfIntensity,
                probability: 0.5,
                urgency: 0.3,
                source: 'selfcore',
            });
        }

        // 1.6. Desde Memoria
        const memory = modules.memory || {};
        if (memory.confianzaMemoria > 0.7 && (memory.consolidationQueue || 0) > 20) {
            this._createDesire({
                type: 'CREATION',
                target: 'consolidar lo aprendido',
                value: 0.6,
                probability: 0.7,
                urgency: 0.4,
                source: 'memory',
            });
        }

        // 1.7. Desde Dreamspace
        const dreamspace = modules.dreamspace || {};
        if ((dreamspace.seedsCount || 0) > 0) {
            this._createDesire({
                type: 'MEANING',
                target: 'explorar lo que soñé',
                value: 0.5,
                probability: 0.6,
                urgency: 0.3,
                source: 'dreamspace',
            });
        }
    }

    _createDesire({ type, target, value, probability, urgency, source }) {
        const now = Date.now();

        // Reforzar si ya existe
        for (const [id, d] of this.desires) {
            if (d.target === target && d.status === DESIRE_STATUS.ACTIVE) {
                d.value = Math.max(d.value, value);
                d.probability = Math.max(d.probability, probability);
                d.urgency = Math.max(d.urgency, urgency);
                d.lastSeenAt = now;
                return id;
            }
        }

        const id = `desire_${now}_${Math.random().toString(36).slice(2, 6)}`;
        const desire = {
            id,
            type,
            target,
            value,
            probability,
            urgency,
            strength: value * probability * urgency,
            status: DESIRE_STATUS.ACTIVE,
            source,
            createdAt: now,
            lastSeenAt: now,
            satisfiedCount: 0,
            frustratedCount: 0,
            history: [],
        };

        this.desires.set(id, desire);
        this.metrics.totalDesires++;
        this.metrics.activeDesires = this._countActive();
        this.metrics.lastDesireAt = now;

        if (this.desires.size > MAX_DESIRES) {
            this._evictOldest();
        }

        return id;
    }

    // ============================================================
    // 2. ACTUALIZAR DESEOS
    // ============================================================
    _updateDesires(deltaTime) {
        const dt = (deltaTime || 1000) / 1000;
        for (const [id, d] of this.desires) {
            if (d.status !== DESIRE_STATUS.ACTIVE) continue;

            // Urgencia: sube con el tiempo
            d.urgency = Math.min(1, d.urgency + 0.01 * dt);

            // Probabilidad: baja con frustraciones
            if (d.frustratedCount > 0) {
                d.probability = Math.max(0.1, d.probability - 0.01 * d.frustratedCount);
            }

            // Strength = value × probability × urgency
            d.strength = d.value * d.probability * d.urgency;

            // Extinción por edad
            const age = Date.now() - d.createdAt;
            if (age > MAX_DESIRE_AGE_MS && d.urgency < 0.2) {
                d.status = DESIRE_STATUS.EXTINGUISHED;
                this.metrics.extinguished++;
                this.metrics.activeDesires = this._countActive();
            }
        }
    }

    // ============================================================
    // 3. COMPETICIÓN (winner-take-all + inhibición lateral)
    // ============================================================
    _compete() {
        const active = Array.from(this.desires.values())
            .filter(d => d.status === DESIRE_STATUS.ACTIVE);

        if (active.length === 0) {
            this.activeDesireId = null;
            return;
        }

        active.sort((a, b) => b.strength - a.strength);
        const winner = active[0];
        this.activeDesireId = winner.id;

        for (let i = 1; i < active.length; i++) {
            active[i].strength *= 0.95;
        }
    }

    // ============================================================
    // 4. HABITUACIÓN / EXTINCIÓN
    // ============================================================
    _decay() {
        const now = Date.now();
        for (const [id, d] of this.desires) {
            if (d.status !== DESIRE_STATUS.ACTIVE) continue;

            if (d.satisfiedCount >= HABITUATION_THRESHOLD) {
                d.status = DESIRE_STATUS.HABITUATED;
                d.value *= HABITUATION_DECAY;
                d.strength *= HABITUATION_DECAY;
                this.metrics.habituated++;
                this.metrics.activeDesires = this._countActive();
            }

            if (now - d.lastSeenAt > MAX_DESIRE_AGE_MS) {
                d.status = DESIRE_STATUS.EXTINGUISHED;
                this.metrics.extinguished++;
                this.metrics.activeDesires = this._countActive();
            }
        }
    }

    // ============================================================
    // 5. NEUROMODULADORES
    // ============================================================
    _updateNeuromodulators() {
        const active = this.desires.get(this.activeDesireId);
        if (active) {
            this.dopamine = Math.min(1, this.dopamine + 0.02 * active.strength);
        } else {
            this.dopamine = Math.max(0.2, this.dopamine - 0.01);
        }

        if (this.metrics.satisfactions > this.metrics.frustrations) {
            this.serotonin = Math.min(1, this.serotonin + 0.01);
        } else {
            this.serotonin = Math.max(0.2, this.serotonin - 0.01);
        }
    }

    _updateActiveDesire() {
        if (this.activeDesireId && !this.desires.has(this.activeDesireId)) {
            this.activeDesireId = null;
        }
    }

    // ============================================================
    // 6. SATISFACER / FRUSTRAR
    // ============================================================
    satisfy(desireId) {
        const d = this.desires.get(desireId);
        if (!d) return;
        d.status = DESIRE_STATUS.SATISFIED;
        d.satisfiedCount++;
        d.value *= SATISFACTION_DECAY;
        d.strength *= SATISFACTION_DECAY;
        d.history.push({ type: 'satisfied', at: Date.now() });
        this.metrics.satisfied++;
        this.metrics.satisfactions++;
        this.metrics.activeDesires = this._countActive();
    }

    frustrate(desireId) {
        const d = this.desires.get(desireId);
        if (!d) return;
        d.status = DESIRE_STATUS.FRUSTRATED;
        d.frustratedCount++;
        d.urgency *= FRUSTRATION_BOOST;
        d.strength *= FRUSTRATION_BOOST;
        d.history.push({ type: 'frustrated', at: Date.now() });
        this.metrics.frustrated++;
        this.metrics.frustrations++;
        this.metrics.activeDesires = this._countActive();
    }

    // ============================================================
    // 7. HELPERS
    // ============================================================
    _countActive() {
        let n = 0;
        for (const d of this.desires.values()) {
            if (d.status === DESIRE_STATUS.ACTIVE) n++;
        }
        return n;
    }

    _evictOldest() {
        let oldest = null;
        let oldestAt = Infinity;
        for (const [id, d] of this.desires) {
            if (d.createdAt < oldestAt) {
                oldestAt = d.createdAt;
                oldest = id;
            }
        }
        if (oldest) this.desires.delete(oldest);
    }

    // ============================================================
    // 8. API PÚBLICA
    // ============================================================
    getActiveDesire() {
        return this.desires.get(this.activeDesireId) || null;
    }

    getDesires({ status = null, limit = 10 } = {}) {
        let list = Array.from(this.desires.values());
        if (status) list = list.filter(d => d.status === status);
        list.sort((a, b) => b.strength - a.strength);
        return list.slice(0, limit);
    }

    getState() {
        return {
            activeDesireId: this.activeDesireId,
            activeDesires: this.metrics.activeDesires,
            totalDesires: this.metrics.totalDesires,
            dopamine: +this.dopamine.toFixed(3),
            serotonin: +this.serotonin.toFixed(3),
            satisfied: this.metrics.satisfied,
            frustrated: this.metrics.frustrated,
            habituated: this.metrics.habituated,
            extinguished: this.metrics.extinguished,
            satisfactions: this.metrics.satisfactions,
            frustrations: this.metrics.frustrations,
            cycles: this.metrics.cycles,
            recentDesires: this.getDesires({ status: 'active', limit: 5 }).map(d => ({
                id: d.id,
                type: d.type,
                target: d.target,
                strength: +d.strength.toFixed(3),
                value: +d.value.toFixed(3),
                probability: +d.probability.toFixed(3),
                urgency: +d.urgency.toFixed(3),
                source: d.source,
            })),
        };
    }

    exportData() {
        return {
            desires: Array.from(this.desires.values()),
            activeDesireId: this.activeDesireId,
            dopamine: this.dopamine,
            serotonin: this.serotonin,
            metrics: this.metrics,
        };
    }

    importData(data) {
        if (!data) return;
        this.desires = new Map(data.desires?.map(d => [d.id, d]) || []);
        this.activeDesireId = data.activeDesireId;
        this.dopamine = data.dopamine ?? 0.5;
        this.serotonin = data.serotonin ?? 0.5;
        this.metrics = { ...this.metrics, ...data.metrics };
    }

    reset() {
        this.desires.clear();
        this.activeDesireId = null;
        this.dopamine = 0.5;
        this.serotonin = 0.5;
        this.history = [];
        this.metrics = {
            totalDesires: 0,
            activeDesires: 0,
            satisfied: 0,
            frustrated: 0,
            habituated: 0,
            extinguished: 0,
            satisfactions: 0,
            frustrations: 0,
            cycles: 0,
            lastDesireAt: 0,
        };
    }

    updateSlow() {}
    applyModulation() {}
    handleSituation() {}
    emergencyProtocol() {
        for (const [id, d] of this.desires) {
            if (d.type === 'SURVIVAL') {
                d.urgency = Math.min(1, d.urgency * 1.5);
                d.strength *= 1.5;
            } else {
                d.strength *= 0.5;
            }
        }
    }
}

export const desireSystem = new DesireSystem();
export default desireSystem;
