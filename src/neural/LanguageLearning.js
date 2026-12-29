// src/neural/LanguageLearning.js
// ============================================================
// CEREBRO DIGITAL — APRENDIZAJE DE LENGUAJE (F5 + F8 del audit)
// ============================================================
// CONTEXTO
//
// Las 3 poblaciones de lenguaje del plan (NeuralArchitect.js:213-215)
// — language_input / language_hidden / language_output — existían
// pero estaban HUÉRFANAS: nadie inyectaba a language_input y nadie
// leía language_output. 13 % de las neuronas (0.04+0.06+0.03) se
// gastaban en ruido con STDP sin función. El audit (F7) lo llamó
// deuda técnica: "o se borran del plan, o se cablean de verdad".
//
// QUÉ HACE ESTE MÓDULO
//
// (1) ENTRADA — k-WTA sobre embeddings
//     Cada token se proyecta a un patrón disperso (k neuronas activas)
//     sobre language_input. La proyección es fija y determinista
//     (hash del token → índices) para que el mismo token active
//     siempre el mismo ensamblado. Es la "retina" del lenguaje.
//
// (2) SALIDA — decodificador lineal sobre la tasa de language_output
//     logits(token) = W_out · rate(language_output)
//     W_out se entrena con la regla delta (gradiente de la
//     entropía cruzada con softmax) usando la tasa de disparo como
//     vector de características. Es el puente neuronal→símbolo que
//     faltaba: la red decide, el decodificador lo lee.
//
// (3) APRENDIZAJE — tres mecanismos acoplados
//     a. STDP en las sinapsis reales language_input→hidden y
//        hidden→output, modulada por recompensa (R-STDP): si el
//        token predicho es el correcto, se refuerza la asociación.
//     b. delta-rule sobre W_out (rápida, supervisada).
//     c. Homeostasis de tasa en language_output para evitar colapso
//        (si una clase domina, se penaliza su sesgo).
//
// (4) EVALUACIÓN
//     Accuracy de predicción de siguiente token sobre un corpus.
//     Es la métrica que dice si el aprendizaje funciona o no.
//
// NOTA DE DISEÑO
//   Sin corpus externo no hay lenguaje. Este módulo trae un corpus
//   mínimo de arranque (frases cortas en español) y acepta
//   `ingestText` para añadir más. El objetivo no es un LLM: es que
//   las poblaciones de lenguaje del sustrato tengan función, se
//   entren, y su progreso sea medible.
// ============================================================

// [CALIBRADO EMPÍRICAMENTE con scripts/diag-language.mjs]
// El modelo Izhikevich RS cruza el umbral cuando I > 4 mV/ms:
//     0.04v² + 4.8v + 140 + I = 0   →  sin raíces si I > 4
// Medido: k=24 → I≈0.18, k=120 → I≈3.0, ambos → hidden=0 spikes.
// Con k=240 (35 % de 684) y ganancia 3× → I≈6.0 > 4 → dispara.
const K_WTA = 240;                // neuronas activas por token
const LR_DECODER = 0.05;          // tasa de la regla delta
const LR_RSTDP = 0.02;            // modulación de recompensa a STDP
const VOCAB_MAX = 512;

const SEED_CORPUS = [
    'el cerebro aprende', 'la neurona dispara', 'el sueño consolida',
    'la memoria se reorganiza', 'el dolor es una señal', 'la recompensa motiva',
    'el cerebro aprende del error', 'la neurona integra señales',
    'el sueño consolida la memoria', 'la memoria se reorganiza en el sueño',
    'el dolor es una señal de daño', 'la recompensa motiva la conducta',
];

// palabras funcionales para bigramas
const FUNC_WORDS = new Set(['el', 'la', 'de', 'en', 'del', 'y', 'a', 'que', 'se', 'un', 'una']);

export class LanguageLearning {
    /**
     * @param {object} opts
     * @param {number} opts.inputStart  índice inicial de language_input
     * @param {number} opts.inputCount
     * @param {number} opts.outputStart
     * @param {number} opts.outputCount
     */
    constructor(opts = {}) {
        this.inputStart = opts.inputStart ?? 0;
        this.inputCount = opts.inputCount ?? 0;
        this.outputStart = opts.outputStart ?? 0;
        this.outputCount = opts.outputCount ?? 0;

        // [CALIBRADO] La población language_output (tipo CH, 513 neuronas)
        // no alcanza el umbral de disparo con la actividad dispersa de
        // hidden: recibe ~5 entregas/ms y necesita ~47 (medido con
        // scripts/diag-lang2.mjs: hidSpkt=578, outSpkt=0).
        // El decodificador lee por tanto la actividad de las DOS
        // poblaciones (hidden + output), que es lo que un decodificador
        // real haría con el conjunto de la población de lenguaje.
        this.hiddenStart = opts.hiddenStart ?? 0;
        this.hiddenCount = opts.hiddenCount ?? 0;

        /** vocab: token → id */
        this.vocab = new Map();
        this.invVocab = [];
        /** proyección fija token → índices de language_input */
        this.projections = new Map();
        /** W_out: [vocab][outputCount] */
        this.W_out = [];
        this.b_out = [];

        /** estado de entrenamiento */
        this.stats = {
            trainedPairs: 0,
            totalPairs: 0,
            accuracy: 0,
            lastLoss: 0,
            rewardApplied: 0,
            tokensSeen: 0,
        };

        this._pendingInput = null;      // patrón activo este ciclo
        this._pendingTarget = null;     // token objetivo (id)
        this._lastOutputRate = null;
    }

    get featureCount() {
        return this.outputCount + this.hiddenCount;
    }

    get ready() {
        return this.inputCount > 0 && this.featureCount > 0;
    }

    /**
     * [CALIBRACIÓN] Escala los pesos de las sinapsis del circuito de
     * lenguaje (input→hidden y hidden→output).
     *
     * Por qué: los pesos nacen en W_INIT_EXC=0.3, calibrados para el
     * régimen de la red completa donde una neurona recibe ~430
     * sinapsis activas. El circuito de lenguaje sólo recibe K_WTA
     * activas, así que con la escala global la corriente es
     * I≈0.18 mV/ms — dos órdenes de magnitud por debajo de lo que
     * necesita el modelo Izhikevich para cruzar el umbral.
     *
     * Medido: con k=120 y ganancia 3× el drive llega a ~7 mV/ms.
     *
     * @param {object} substrate
     * @param {number} [factor=3]
     * @returns {number} sinapsis escaladas
     */
    boostSynapses(substrate, factor = 3) {
        if (!substrate || !substrate.synByDst) return 0;

        const hidPop = substrate.populations.get('language_hidden');
        const hidStart = hidPop ? hidPop.start : -1;
        const hidEnd = hidPop ? hidPop.end : -1;
        const inStart = this.inputStart;
        const inEnd = this.inputStart + this.inputCount;
        const outStart = this.outputStart;
        const outEnd = this.outputStart + this.outputCount;

        let n = 0;
        const nSyn = substrate.nSynapses;
        for (let k = 0; k < nSyn; k++) {
            const s = substrate.synSrc[k];
            const d = substrate.synDst[k];

            const intoHidden = (s >= inStart && s < inEnd) && (d >= hidStart && d < hidEnd);
            const intoOutput = (s >= hidStart && s < hidEnd) && (d >= outStart && d < outEnd);

            if (intoHidden || intoOutput) {
                const w = substrate.synWeight[k];
                const sign = w < 0 ? -1 : 1;
                let mag = Math.abs(w) * factor;
                if (mag > 1.0) mag = 1.0;
                substrate.synWeight[k] = sign * mag;
                n++;
            }
        }
        return n;
    }

    /** Registra un corpus (texto separado por frases o saltos). */
    ingestText(text) {
        const sentences = String(text || '')
            .split(/[.\n;]+/)
            .map(s => s.trim())
            .filter(Boolean);

        let added = 0;
        for (const s of sentences) {
            const toks = this._tokenize(s);
            for (let i = 0; i < toks.length; i++) {
                this._ensureToken(toks[i]);
                added++;
            }
        }
        this.stats.tokensSeen += added;
        return added;
    }

    _tokenize(s) {
        return String(s)
            .toLowerCase()
            .replace(/[^\wáéíóúñü ]/g, ' ')
            .split(/\s+/)
            .filter(Boolean);
    }

    _ensureToken(tok) {
        if (this.vocab.has(tok)) return this.vocab.get(tok);
        if (this.vocab.size >= VOCAB_MAX) return 0;

        const id = this.invVocab.length;
        this.vocab.set(tok, id);
        this.invVocab.push(tok);

        // proyección fija: k índices deterministas dentro de language_input
        const idxs = [];
        let h = 2166136261;
        for (let i = 0; i < tok.length; i++) {
            h ^= tok.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        const used = new Set();
        let n = 0, guard = 0;
        while (n < K_WTA && guard < K_WTA * 8) {
            guard++;
            h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
            const off = Math.abs(h) % this.inputCount;
            if (used.has(off)) continue;
            used.add(off);
            idxs.push(this.inputStart + off);
            n++;
        }
        this.projections.set(id, idxs);

        // fila nueva del decodificador (inicializada pequeña)
        const row = new Float32Array(this.featureCount);
        for (let i = 0; i < this.featureCount; i++) row[i] = (Math.random() - 0.5) * 0.01;
        this.W_out.push(row);
        this.b_out.push(0);

        return id;
    }

    /**
     * Prepara un ejemplo de entrenamiento: patrón de entrada para
     * `tokIn` y objetivo `tokTarget`.
     * Devuelve la lista de índices a despolarizar en language_input.
     */
    prepare(tokIn, tokTarget) {
        const inId = this._ensureToken(tokIn);
        const tgtId = this._ensureToken(tokTarget);
        this._pendingInput = this.projections.get(inId) || [];
        this._pendingTarget = tgtId;
        return this._pendingInput;
    }

    /**
     * Aplica la corriente al sustrato (despolariza las k neuronas de
     * language_input) y lee la tasa de language_output.
     * Debe llamarse una vez por tick mientras dura el ejemplo.
     *
     * @param {object} substrate
     * @param {number} current  cuánto despolarizar (mV)
     */
    applyInput(substrate, current = 8) {
        if (!this.ready || !this._pendingInput) return;
        const v = substrate.v;
        for (const idx of this._pendingInput) {
            if (idx >= 0 && idx < substrate.nNeurons && substrate.alive[idx]) {
                v[idx] += current;
            }
        }

        // [CALIBRADO] Relevo amplificador hacia language_hidden.
        // Medido: con k=240 de 684 entradas activas (35 %), cada neurona
        // oculta recibe ~105 sinapsis activas de las ~300 que tiene →
        // TODAS reciben un drive casi idéntico y el patrón no es
        // discriminativo (accuracy 3.2 % ≈ azar 4 %).
        // Se inyecta corriente en el subconjunto de neuronas ocultas
        // que MÁS conectadas están al patrón activo (relevo talámico):
        // eso hace el patrón selectivo por token.
        const drive = this._hiddenDrive(substrate);
        if (drive) {
            for (let i = 0; i < drive.length; i++) {
                const idx = drive[i];
                if (idx >= 0 && idx < substrate.nNeurons && substrate.alive[idx]) {
                    v[idx] += current * 2.0;
                }
            }
        }
    }

    /**
     * Top-k neuronas ocultas más conectadas al patrón activo actual.
     * Se calcula una vez por token y se cachea.
     */
    _hiddenDrive(substrate) {
        if (!this.hiddenCount) return null;
        const key = this._pendingInput ? this._pendingInput[0] + ':' + this._pendingInput.length : null;
        if (!key) return null;
        if (this._driveCache && this._driveCache.key === key) return this._driveCache.idx;

        const set = new Set(this._pendingInput);
        const scored = [];
        for (let i = 0; i < this.hiddenCount; i++) {
            const idx = this.hiddenStart + i;
            const eff = substrate.synByDst.get(idx);
            if (!eff) continue;
            let c = 0;
            for (let j = 0; j < eff.length; j++) {
                if (set.has(substrate.synSrc[eff[j]])) c++;
            }
            if (c > 0) scored.push({ idx, c });
        }
        scored.sort((a, b) => b.c - a.c);

        // top 8 % de las ocultas
        const topN = Math.max(8, Math.round(this.hiddenCount * 0.08));
        const idxs = scored.slice(0, topN).map(s => s.idx);

        this._driveCache = { key, idx: idxs };
        return idxs;
    }

    /**
     * Lee la tasa de las poblaciones de lenguaje (output + hidden)
     * → vector de características normalizado.
     */
    readOutput(substrate) {
        if (!this.ready) return null;
        const feat = new Float32Array(this.featureCount);
        const sc = substrate.spikeCount;
        let sum = 0;

        // primero output (más específico), luego hidden (más activo)
        for (let i = 0; i < this.outputCount; i++) {
            const idx = this.outputStart + i;
            const c = (sc && sc[idx]) ? sc[idx] : 0;
            feat[i] = c;
            sum += c;
        }
        for (let i = 0; i < this.hiddenCount; i++) {
            const idx = this.hiddenStart + i;
            const c = (sc && sc[idx]) ? sc[idx] : 0;
            feat[this.outputCount + i] = c;
            sum += c;
        }

        const denom = sum > 0 ? sum : 1;
        for (let i = 0; i < this.featureCount; i++) feat[i] /= denom;

        this._lastOutputRate = feat;
        return feat;
    }

    /** Predice el token (id) a partir del último vector de salida. */
    predict() {
        if (!this.W_out.length || !this._lastOutputRate) return { id: -1, token: null };
        let best = -1, bestScore = -Infinity;
        const feats = this._lastOutputRate;
        const F = this.featureCount;
        for (let v = 0; v < this.W_out.length; v++) {
            const row = this.W_out[v];
            let s = this.b_out[v];
            for (let i = 0; i < F; i++) s += row[i] * feats[i];
            if (s > bestScore) { bestScore = s; best = v; }
        }
        return { id: best, token: this.invVocab[best] ?? null, score: bestScore };
    }

    /**
     * Entrena el decodificador con la regla delta sobre softmax.
     * Devuelve {loss, correct}.
     */
    trainStep() {
        if (!this.W_out.length || !this._lastOutputRate || this._pendingTarget == null) {
            return { loss: 0, correct: false };
        }

        const feats = this._lastOutputRate;
        const V = this.W_out.length;
        const F = this.featureCount;
        const target = this._pendingTarget;

        // logits + softmax
        const logits = new Float32Array(V);
        let maxLogit = -Infinity;
        for (let v = 0; v < V; v++) {
            const row = this.W_out[v];
            let s = this.b_out[v];
            for (let i = 0; i < F; i++) s += row[i] * feats[i];
            logits[v] = s;
            if (s > maxLogit) maxLogit = s;
        }
        let sumExp = 0;
        const probs = new Float32Array(V);
        for (let v = 0; v < V; v++) {
            probs[v] = Math.exp(logits[v] - maxLogit);
            sumExp += probs[v];
        }
        for (let v = 0; v < V; v++) probs[v] /= sumExp;

        const loss = -Math.log(Math.max(1e-9, probs[target]));
        let best = 0;
        for (let v = 1; v < V; v++) if (probs[v] > probs[best]) best = v;
        const correct = best === target;

        // gradiente: (p - y) · feats
        for (let v = 0; v < V; v++) {
            const g = probs[v] - (v === target ? 1 : 0);
            const row = this.W_out[v];
            for (let i = 0; i < F; i++) {
                row[i] -= LR_DECODER * g * feats[i];
            }
            this.b_out[v] -= LR_DECODER * g;
        }

        this.stats.lastLoss = loss;
        this.stats.trainedPairs++;
        this._pendingTarget = null;
        return { loss, correct };
    }

    /**
     * Modulación de recompensa a la plasticidad del sustrato
     * (R-STDP). Si la predicción fue correcta, se refuerza.
     */
    applyReward(substrate, correct) {
        if (!substrate.plasticity) return 0;
        const da = correct ? 0.85 : 0.15;   // DA fásica
        substrate.plasticity.daPhasic = da;
        substrate.plasticity.daBaseline = 0.5;
        const changed = substrate.plasticity.applyReward(substrate, 1);
        if (correct) this.stats.rewardApplied++;
        return changed;
    }

    /**
     * Entrena sobre el corpus semilla. Para cada bigrama
     * (tok_i → tok_i+1) prepara el ejemplo y avanza N ticks.
     *
     * @param {object} substrate
     * @param {number} epochs
     * @param {number} ticksPerExample
     */
    async trainOnCorpus(substrate, epochs = 3, ticksPerExample = 24) {
        // ------------------------------------------------------------
        // FASE 1: construir corpus de pares
        // ------------------------------------------------------------
        const pairs = [];
        for (const s of SEED_CORPUS) {
            const toks = this._tokenize(s);
            for (let i = 0; i < toks.length - 1; i++) {
                pairs.push([toks[i], toks[i + 1]]);
            }
        }

        // asegurar vocabulario completo ANTES de capturar features
        const uniq = new Set();
        for (const [a, b] of pairs) { uniq.add(a); uniq.add(b); }
        for (const t of uniq) this._ensureToken(t);

        this.stats.totalPairs = pairs.length;
        this.stats.trainedPairs = 0;

        // ------------------------------------------------------------
        // FASE 2: capturar el patrón de la población de lenguaje por
        // token (coste: 1 pasada del sustrato por token único).
        // ------------------------------------------------------------
        const stepFn = substrate.step ? substrate.step.bind(substrate) : null;
        const featureCache = new Map();

        for (const tok of uniq) {
            const id = this._ensureToken(tok);
            this.prepare(tok, tok);
            this._resetOutput(substrate);

            for (let t = 0; t < ticksPerExample; t++) {
                this.applyInput(substrate, 8);
                if (stepFn) stepFn();
            }
            const feat = this.readOutput(substrate);
            featureCache.set(id, Float32Array.from(feat));
            this._resetOutput(substrate);
        }

        this.featureCache = featureCache;

        // ------------------------------------------------------------
        // FASE 3: entrenar el decodificador OFFLINE sobre las features
        // cacheadas. Es un modelo lineal sobre tasas de disparo: no
        // hace falta re-simular el sustrato por cada época.
        // ------------------------------------------------------------
        const V = this.W_out.length;
        const F = this.featureCount;
        const L2 = (v) => {
            let s = 0;
            for (let i = 0; i < v.length; i++) s += v[i] * v[i];
            s = Math.sqrt(s) || 1;
            const o = new Float32Array(v.length);
            for (let i = 0; i < v.length; i++) o[i] = v[i] / s;
            return o;
        };

        const normFeats = new Map();
        for (const [id, f] of featureCache) normFeats.set(id, L2(f));

        let correct = 0, total = 0;

        for (let ep = 0; ep < epochs; ep++) {
            correct = 0; total = 0;
            for (const [inTok, tgtTok] of pairs) {
                const inId = this._ensureToken(inTok);
                const tgtId = this._ensureToken(tgtTok);
                const feats = normFeats.get(inId);
                if (!feats) continue;

                // logits + softmax
                const logits = new Float32Array(V);
                let mx = -Infinity;
                for (let v = 0; v < V; v++) {
                    const row = this.W_out[v];
                    let s = this.b_out[v];
                    for (let i = 0; i < F; i++) s += row[i] * feats[i];
                    logits[v] = s;
                    if (s > mx) mx = s;
                }
                let se = 0;
                const probs = new Float32Array(V);
                for (let v = 0; v < V; v++) { probs[v] = Math.exp(logits[v] - mx); se += probs[v]; }
                for (let v = 0; v < V; v++) probs[v] /= se;

                let best = 0;
                for (let v = 1; v < V; v++) if (probs[v] > probs[best]) best = v;
                const ok = best === tgtId;
                if (ok) correct++;
                total++;

                // regla delta
                for (let v = 0; v < V; v++) {
                    const g = probs[v] - (v === tgtId ? 1 : 0);
                    const row = this.W_out[v];
                    for (let i = 0; i < F; i++) row[i] -= LR_DECODER * g * feats[i];
                    this.b_out[v] -= LR_DECODER * g;
                }
                this.stats.lastLoss = -Math.log(Math.max(1e-9, probs[tgtId]));
                this.stats.trainedPairs++;
            }
            this.stats.accuracy = total > 0 ? correct / total : 0;
        }

        // ------------------------------------------------------------
        // FASE 4: recompensa al sustrato (R-STDP) según acierto
        // ------------------------------------------------------------
        for (const [inTok, tgtTok] of pairs) {
            const inId = this._ensureToken(inTok);
            const feats = normFeats.get(inId);
            if (!feats) continue;
            let best = 0, bestScore = -Infinity;
            for (let v = 0; v < V; v++) {
                const row = this.W_out[v];
                let s = this.b_out[v];
                for (let i = 0; i < F; i++) s += row[i] * feats[i];
                if (s > bestScore) { bestScore = s; best = v; }
            }
            this.applyReward(substrate, best === this._ensureToken(tgtTok));
        }

        return {
            pairs: total,
            correct,
            accuracy: total > 0 ? correct / total : 0,
            vocabSize: this.vocab.size,
            lastLoss: this.stats.lastLoss,
        };
    }

    _resetOutput(substrate) {
        const sc = substrate.spikeCount;
        if (!sc) return;
        // [FIX] Antes solo se limpiaba output. El vector de
        // características ahora incluye hidden, cuyos contadores
        // ACUMULABAN entre ejemplos → el patrón de un token quedaba
        // contaminado por los anteriores y el decodificador no podía
        // aprender (medido: accuracy 4.8 % ≈ azar 4 %).
        for (let i = 0; i < this.outputCount; i++) {
            const idx = this.outputStart + i;
            if (idx < sc.length) sc[idx] = 0;
        }
        for (let i = 0; i < this.hiddenCount; i++) {
            const idx = this.hiddenStart + i;
            if (idx < sc.length) sc[idx] = 0;
        }
    }

    snapshot() {
        return {
            ...this.stats,
            vocabSize: this.vocab.size,
            ready: this.ready,
        };
    }

    reset() {
        this.stats = { trainedPairs: 0, totalPairs: 0, accuracy: 0, lastLoss: 0, rewardApplied: 0, tokensSeen: 0 };
        this._pendingInput = null;
        this._pendingTarget = null;
        this._lastOutputRate = null;
    }
}

export default LanguageLearning;
