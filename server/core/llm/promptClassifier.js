// @typecheck
/**
 * Prompt Complexity Classifier — auto-tier model selection.
 *
 * Pipeline, evaluated in order, cheapest first. A chat turn waits for this
 * before anything streams, so every stage is bounded:
 *   1. Universal heuristic shortcut — language-agnostic structural signals
 *      (length, code fences, math operators, URLs, lists). High-confidence
 *      cases (short plain questions / very long / heavy code) return
 *      immediately with no call at all.
 *   2. In-memory cache — repeat prompts (same message + same available
 *      tiers) reuse the previous decision. TTL 10 min, LRU eviction.
 *   3. classify-service — the CPU zero-shot classifier, a few hundred ms,
 *      when it is installed (tierClassifierService.js). Deadline-bound.
 *   4. LLM classifier — only when the service is absent or undecided.
 *      Multilingual prompt with few-shot examples in EN/NL/DE/ES so the
 *      model classifies by intent regardless of language. Model is
 *      admin-configurable via the `auto_classifier_model` config key
 *      (defaults to the fast tier). Hard time limit, truncated input.
 *   5. Heuristic verdict when everything above had no answer.
 *
 * Tier-key normalisation maps the legacy `pro`/`smart` keys to their
 * modern equivalents (`deep_thinking`/`thinking`) when configured.
 */

const crypto = require('crypto');
const configStore = require('../../stores/configStore');
const log = require('../../telemetry/log');
const { fallback } = require('../../utils/bestEffort');

// ─── Universal Heuristic Signals ──────────────────────────────────
// These patterns are deliberately language-independent: they look at
// punctuation, code/math syntax, URLs, list structure, and length.
// Any natural-language keyword detection is delegated to the LLM stage.

const CODE_FENCE = /```/;
const CODE_PUNCTUATION = /[{}();].*[{}();]/;            // any two of these on one line
const ARROW_FN = /=>/;
const SEMICOLON_DENSITY = /;.*;/;                       // ≥ 2 semicolons

const MATH_OPERATORS = /[∑∫≈≥≤≠±√π]/;
const MATH_SEQ_OPS = /[+\-*/^=]{2,}/;                   // **, ==, +=, ^=
const MATH_ARITHMETIC = /\d+\s*[+\-*/^]\s*\d+/;          // 12+34, 5*7

const URL_PATTERN = /\bhttps?:\/\/|www\./gi;
const LIST_LINE = /^\s*(?:[-*•]|\d+[.)])\s+\S/m;

// ─── Cache ────────────────────────────────────────────────────────

/** The LLM stage may hold a turn this long, whatever the adapter does with timeoutMs. */
const LLM_DEADLINE_MS = require('../../utils/envNumber.mts').envInt('AUTO_TIER_LLM_DEADLINE_MS', 2000, { min: 1 });
/** The LLM sees the start and the end of a long message; intent lives there. */
const LLM_HEAD_CHARS = 1500;
const LLM_TAIL_CHARS = 500;
/** A plain question this short never needs more than the fast tier. */
const SHORT_PLAIN_MAX = 40;

const CACHE_MAX = 500;
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // key → { value, ts }

/**
 * @param {string} key
 */
function cacheGet(key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.ts > CACHE_TTL_MS) {
        cache.delete(key);
        return null;
    }
    // Refresh LRU position
    cache.delete(key);
    cache.set(key, entry);
    return entry.value;
}

/**
 * @param {string} key
 * @param {{ tier: string; reason: string; score?: number }} value
 */
function cacheSet(key, value) {
    if (cache.size >= CACHE_MAX) {
        // Evict oldest (Map iterates insertion order)
        const firstKey = cache.keys().next().value;
        if (firstKey !== undefined) cache.delete(firstKey);
    }
    cache.set(key, { value, ts: Date.now() });
}

function clearClassifierCache() {
    cache.clear();
}

/**
 * @param {string} message
 * @param {string[]} availableTiers
 * @param {crypto.BinaryLike} classifierModel
 * @param {string} [previousTier] the conversation's earlier tier: the LLM sees it, so the verdict depends on it
 */
function buildCacheKey(message, availableTiers, classifierModel, previousTier = '') {
    const msg = typeof message === 'string' ? message : JSON.stringify(message);
    const shape = [...availableTiers].sort().join(',');
    const h = crypto.createHash('sha1');
    h.update(msg);
    h.update('');
    h.update(shape);
    h.update('');
    h.update(classifierModel || '');
    h.update('\x01');
    h.update(previousTier);
    return h.digest('hex');
}

// ─── Heuristic Classifier ─────────────────────────────────────────

/**
 * @param {string} message
 */
function classifyPromptComplexity(message) {
    if (!message || typeof message !== 'string') {
        return { tier: 'fast', score: 0, reason: 'empty input', confident: true };
    }

    const msg = message.trim();
    const len = msg.length;
    /** @type {string[]} */
    const reasons = [];
    let score = 0;

    // ── High-confidence shortcut: very short input ──
    // Any language: a 1–12 char input is a greeting/ack, never deep work.
    if (len <= 12) {
        return { tier: 'fast', score: 0, reason: 'very short input', confident: true };
    }

    // ── High-confidence shortcut: a short, plain question ──
    // "what is the capital of France?" — one line ending in its only question
    // mark, no code/URL/math/list. A short INSTRUCTION ("Write a 2000-word
    // essay on WW2") is not this: it can be writer or deep work, so it goes on
    // to the classifier.
    if (len <= SHORT_PLAIN_MAX && !msg.includes('\n') && msg.endsWith('?') && (msg.match(/\?/g) || []).length === 1
        && !CODE_PUNCTUATION.test(msg) && !ARROW_FN.test(msg) && !CODE_FENCE.test(msg)
        && !MATH_OPERATORS.test(msg) && !MATH_ARITHMETIC.test(msg) && !/\bhttps?:\/\/|www\./i.test(msg)) {
        return { tier: 'fast', score: 0, reason: 'short plain question', confident: true };
    }

    // ── Code signals ──
    let codeHits = 0;
    if (CODE_FENCE.test(msg)) codeHits += 2;
    if (CODE_PUNCTUATION.test(msg)) codeHits += 1;
    if (ARROW_FN.test(msg)) codeHits += 1;
    if (SEMICOLON_DENSITY.test(msg)) codeHits += 1;
    if (codeHits >= 2) {
        score += 3;
        reasons.push('code');
    } else if (codeHits >= 1) {
        score += 1;
        reasons.push('code-ish');
    }

    // ── Math signals ──
    let mathHits = 0;
    if (MATH_OPERATORS.test(msg)) mathHits += 2;
    if (MATH_SEQ_OPS.test(msg)) mathHits += 1;
    if (MATH_ARITHMETIC.test(msg)) mathHits += 1;
    if (mathHits >= 2) {
        score += 2;
        reasons.push('math');
    } else if (mathHits >= 1) {
        score += 1;
        reasons.push('math-ish');
    }

    // ── URL / research signals ──
    const urls = (msg.match(URL_PATTERN) || []).length;
    if (urls >= 3) {
        score += 2;
        reasons.push('many URLs');
    } else if (urls >= 1) {
        score += 1;
        reasons.push('URL present');
    }

    // ── List structure (multi-step) ──
    if (LIST_LINE.test(msg)) {
        score += 1;
        reasons.push('list/steps');
    }

    // ── Multiple questions ──
    const questionMarks = (msg.match(/\?/g) || []).length;
    if (questionMarks >= 3) {
        score += 2;
        reasons.push('many questions');
    } else if (questionMarks >= 2) {
        score += 1;
        reasons.push('two questions');
    }

    // ── Length scaling ──
    // Length alone is a weak signal of complexity — verbose questions are not
    // necessarily heavy reasoning tasks. Keep the contribution small so the
    // semantic signals (code, math, URLs) dominate.
    if (len > 1500) {
        score += 1;
        reasons.push('very long');
    } else if (len > 500) {
        score += 1;
        reasons.push('long');
    }

    // ── High-confidence shortcuts ──
    // Only extreme structural signals (lots of URLs to research, very large
    // code blocks to analyse) shortcut to deep_thinking. Long prose alone is
    // NOT enough — the LLM stage decides whether long = complex.
    const codeFenceLines = /** @type {string[]} */ (msg.match(/```[\s\S]*?```/g) || [])
        .reduce((acc, block) => acc + block.split('\n').length, 0);
    if (urls >= 3 || codeFenceLines > 40) {
        return {
            tier: 'deep_thinking',
            score,
            reason: reasons.join(', ') || 'heavy input',
            confident: true,
        };
    }

    // ── Score-based tier (medium confidence) ──
    /** @type {string} */
    let tier;
    if (score >= 8) tier = 'deep_thinking';
    else if (score >= 3) tier = 'thinking';
    else tier = 'fast';

    // Confident heuristic verdicts:
    //   - very short input (handled at the top, len ≤ 12 → fast)
    //   - very heavy structural input (handled above → deep_thinking)
    //   - score ≥ 8 (overwhelming heavy signals → deep_thinking)
    // Everything else is ambiguous and should defer to the LLM, which knows
    // the user's language and can distinguish thinking vs flow vs writer.
    const confident = score >= 8;

    return { tier, score, reason: reasons.join(', ') || 'standard query', confident };
}

// ─── LLM Classifier ───────────────────────────────────────────────

/**
 * @param {string[]} availableTiers
 */
function buildClassifierPrompt(availableTiers) {
    // Each tier description names a single, non-overlapping trigger. The
    // tiers are ordered from cheapest/simplest to heaviest so the model
    // reads them as an escalation ladder.
    /** @type {Record<string, string>} */
    const tierDescriptions = {
        fast:
            'fast — One-shot, low-effort answers. Greetings, acks, quick factual lookups, ' +
            'short translations, casual chat, single-sentence questions. Default for anything trivial.',
        thinking:
            'thinking — Single-pass reasoning on a focused problem. Code writing/debugging, ' +
            'one-topic explanations, comparisons, "how does X work", analysis of a single artefact. ' +
            'No multi-stage planning required.',
        standard:
            'standard — A multi-stage workflow tier (called "Flow") that runs a planner + tools + ' +
            'verifier pipeline. Use ONLY when the request clearly benefits from breaking the work ' +
            'into distinct phases the assistant must execute itself: e.g. "plan and then build X", ' +
            '"research topic Y, then write a structured report with sources", "design X, then ' +
            'implement it, then test it", or any task where the user expects the assistant to ' +
            'orchestrate several tools/skills end-to-end. Do NOT pick standard for ordinary ' +
            'questions, single-pass code help, or simple long-form writing.',
        writer:
            'writer — Pure long-form content production where the deliverable is the prose itself. ' +
            'Essays, articles, blog posts, stories, poems, emails, marketing copy, ghostwriting, ' +
            'rewrites/translations of long text. Pick writer over standard when the user just ' +
            'wants the text, not a multi-stage process.',
        deep_thinking:
            'deep_thinking — One careful, heavy single-pass answer. Deep research synthesis, ' +
            'complex multi-domain reasoning, advanced math/proofs, architecture trade-off ' +
            'analysis, "think carefully about X". Pick deep_thinking over standard when the ' +
            'user wants a single thorough answer, not an orchestrated workflow.',
    };

    const order = ['fast', 'thinking', 'standard', 'writer', 'deep_thinking'];
    const descriptions = order
        .filter(t => availableTiers.includes(t) && tierDescriptions[t])
        .map(t => `• ${tierDescriptions[t]}`)
        .join('\n');

    const longFormTier = availableTiers.includes('writer')
        ? 'writer'
        : (availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking');
    const followTier = availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking';
    const flowExample = availableTiers.includes('standard')
        ? '\n"plan a 3-phase migration from MySQL to Postgres, then write the runbook" → standard'
        + '\n"research current EU AI Act articles, summarise findings, and produce a compliance checklist" → standard'
        : '';

    return `You are a multilingual query classifier. The user message may be in ANY language (English, Dutch, German, Spanish, French, Italian, Portuguese, Polish, Turkish, Arabic, Chinese, Japanese, etc.). Classify by intent, NOT by language. Respond with ONLY the tier name — one word, nothing else.

Available tiers (escalation ladder, cheapest first):
${descriptions}

Decision order — try each tier in turn and stop at the first match:
1. Trivial / one-line / greeting → fast
2. Single-pass technical or analytical question → thinking
3. Pure long-form writing deliverable → ${longFormTier}
4. Multi-stage orchestrated workflow (plan + execute + verify, multiple distinct phases) → ${availableTiers.includes('standard') ? 'standard' : longFormTier}
5. Heavy single-pass reasoning / deep research / architecture / proofs → ${availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking'}

Examples:
"hoi" → fast
"what is the capital of France?" → fast
"erkläre mir, wie ein neuronales Netz funktioniert" → thinking
"fix this null pointer in my Java code" → thinking
"compara las arquitecturas de microservicios y monolitos" → thinking
"schrijf een uitgebreid rapport over klimaatverandering" → ${longFormTier}${flowExample}
"investiga a fondo el impacto regulatorio del AI Act y dame un análisis" → ${availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking'}
"prove that the halting problem is undecidable" → ${availableTiers.includes('deep_thinking') ? 'deep_thinking' : 'thinking'}

Follow-ups: the message may start with a line such as "[context: previous tier=thinking]". It names the tier the conversation's previous turn ran on; it is not part of the message. A follow-up that continues the earlier work ("continue", "ga door", "same for Germany", "en nu voor Frankrijk", "make it shorter") keeps that previous tier. Only a clearly different, lighter or heavier request changes it.
"[context: previous tier=${followTier}]\ncontinue" → ${followTier}
"[context: previous tier=${followTier}]\nen nu hetzelfde voor Duitsland, met bronnen" → ${followTier}
"[context: previous tier=thinking]\nthanks, what time is it in Tokyo?" → fast

Hard rules:
- Default to "fast" for anything ambiguous or short, unless a context line says the conversation already runs on a heavier tier and this continues it.
- "standard" is the WORKFLOW tier — only pick it when the user clearly asks the assistant to run multiple distinct phases (plan → do → verify, or research → write → check). When in doubt between standard and any other tier, do NOT pick standard.
- "deep_thinking" is for ONE big careful answer, not for multi-phase work.
- "writer" is for prose deliverables, not for analysis or planning.
- Respond with ONLY the tier name, no punctuation, no explanation.`;
}

// Start and end of a long message: the ask is usually at one of the two.
/**
 * @param {string} text
 */
function truncateForLLM(text) {
    if (text.length <= LLM_HEAD_CHARS + LLM_TAIL_CHARS) return text;
    return `${text.slice(0, LLM_HEAD_CHARS)}\n…\n${text.slice(-LLM_TAIL_CHARS)}`;
}

// Map legacy tier keys to current ones if the modern key is configured.
/**
 * @param {string} suggested
 */
function normaliseTierKey(suggested, tiers) {
    if (!suggested) return suggested;
    if (suggested === 'pro' && tiers.deep_thinking?.modelId) return 'deep_thinking';
    if (suggested === 'smart' && tiers.thinking?.modelId) return 'thinking';
    if (suggested === 'deep_thinking' && !tiers.deep_thinking?.modelId && tiers.pro?.modelId) return 'pro';
    return suggested;
}

// Salvage a tier name from a verbose LLM reply (reasoning models sometimes
// preface the answer with prose despite the "one word only" instruction).
// The answer word conventionally comes last, so the LAST whole-word tier
// mention wins. \b handles deep_thinking vs thinking (_ is a word char).
/**
 * @param {string} content
 */
function extractTierWord(content, tiers) {
    if (!content || typeof content !== 'string') return null;
    const candidates = new Set([...Object.keys(tiers), 'pro', 'smart']);
    /** @type {{ index: number; word: string; } | null} */
    let best = null;
    for (const word of candidates) {
        const safe = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const rx = new RegExp(`\\b${safe}\\b`, 'gi');
        /** @type {RegExpExecArray | null} */
        let m;
        while ((m = rx.exec(content)) !== null) {
            if (!best || m.index > best.index) best = { index: m.index, word };
        }
    }
    return best ? best.word.toLowerCase() : null;
}

/**
 * Whether a Privacy Shield covers this turn. A shield that cannot be resolved
 * counts as on: the cost is a heuristic tier choice, the alternative is
 * unmasked text at a provider.
 * @param {string|null} userOrgId
 * @param {string|null} userId
 * @returns {Promise<boolean>}
 */
async function isShieldOn(userOrgId, userId) {
    try {
        const shield = await require('../privacy/orgShield').resolveShieldFor({ orgId: userOrgId, userId });
        return !!shield?.enabled;
    } catch (_) {
        return true;
    }
}

/**
 * Whether a model runs on a self-hosted runtime, by its STORED provider type.
 * @param {string} modelId
 * @returns {Promise<boolean>}
 */
async function isLocalModel(modelId) {
    try {
        const provider = await require('../aiAgent').getProviderForModel(modelId);
        return require('../providers/localModels').isLocalProviderType(provider?.providerType);
    } catch (_) {
        return false;
    }
}

/**
 * Classify a message using heuristic shortcut → cache → LLM.
 *
 * @param {string} message
 * @param {Record<string, { modelId?: string, [key: string]: unknown } | null | undefined> | null | undefined} tiers - Tier config map (key → { modelId, ... })
 * @param {{ userOrgId?: string|null, userId?: string|null, previousTier?: string|null }} [opts] `userOrgId`: Org ID for EU-mode
 *   tier overrides and the Privacy Shield; `userId`: User ID, for a personal account's own Privacy
 *   Shield; `previousTier`: the tier the conversation's previous turn ran on (none on a first turn).
 *   A short confirmation after a heavier turn inherits it (method 'inherit'), and the LLM stage sees
 *   it as one context line, never the earlier text.
 * @returns {Promise<{tier: string, method: string, reason: string, score?: number}>}
 */
async function classifyWithLLM(message, tiers, { userOrgId = null, userId = null, previousTier = null } = {}) {
    if (!tiers) {
        const { getEUAwareTiers } = require('./modelResolver');
        tiers = await getEUAwareTiers({ userOrgId });
    }

    const availableTiers = Object.entries(tiers)
        .filter(([_, t]) => t.modelId)
        .map(([key]) => key);

    if (availableTiers.length === 0) {
        return { tier: 'fast', method: 'fallback', reason: 'no tiers configured' };
    }

    const msgText = typeof message === 'string' ? message : JSON.stringify(message);

    // A previous tier that is still configured; anything else is a first turn.
    const prevTier = typeof previousTier === 'string' && tiers[previousTier]?.modelId ? previousTier : null;

    // Stage 1: heuristic shortcut for high-confidence cases.
    const heuristic = classifyPromptComplexity(msgText);
    // "ja", "doe maar", a short plain question: in a conversation that already
    // runs on a heavier tier this continues its work, so it stays there (with
    // that tier's output ceiling and its warm cache) instead of going to fast.
    if (heuristic.confident && heuristic.tier === 'fast' && prevTier && prevTier !== 'fast') {
        log.info(`[Classifier] inherit: tier="${prevTier}" (${heuristic.reason} after a ${prevTier} turn)`);
        return { tier: prevTier, method: 'inherit', reason: `${heuristic.reason}, continues the previous turn` };
    }
    if (heuristic.confident) {
        const tier = tiers[heuristic.tier]?.modelId
            ? heuristic.tier
            : (tiers[normaliseTierKey(heuristic.tier, tiers)]?.modelId
                ? normaliseTierKey(heuristic.tier, tiers)
                : 'fast');
        const finalTier = tiers[tier]?.modelId ? tier : 'fast';
        log.info(`[Classifier] shortcut: tier="${finalTier}" (${heuristic.reason})`);
        return { tier: finalTier, method: 'shortcut', reason: heuristic.reason };
    }

    // Resolve classifier model: admin override → fast tier → bail.
    const adminModel = await configStore.getConfig('auto_classifier_model').catch((e) => fallback('core/llm/promptClassifier:classifyWithLLM', e, null));
    const classifyModel = (typeof adminModel === 'string' && adminModel.trim())
        ? adminModel.trim()
        : tiers.fast?.modelId;

    // Stage 2: cache lookup.
    const cacheKey = buildCacheKey(msgText, availableTiers, classifyModel || '', prevTier || '');
    const cached = cacheGet(cacheKey);
    if (cached) {
        log.info(`[Classifier] cache: tier="${cached.tier}"`);
        return { tier: cached.tier, method: 'cache', reason: cached.reason, ...(typeof cached.score === 'number' ? { score: cached.score } : {}) };
    }

    // Stage 3: classify-service (CPU, a few hundred ms) when it is installed.
    const viaService = await require('./tierClassifierService')
        .classifyTierViaService(msgText, tiers, { heuristic })
        .catch((e) => fallback('core/llm/promptClassifier:classifyWithLLM#2', e, null));
    if (viaService && tiers[viaService.tier]?.modelId) {
        const out = { tier: viaService.tier, method: 'classifier', reason: `classifier (${viaService.score.toFixed(2)})`, score: viaService.score };
        cacheSet(cacheKey, { tier: out.tier, reason: out.reason, score: out.score });
        return out;
    }

    // The LLM stage sends the RAW message, and it runs before any chat's
    // Privacy Shield gate. With a shield on, the unmasked text may go to an
    // in-tenant (local runtime) classifier only; otherwise the heuristic
    // decides. Decided on the STORED provider type, never a URL guess.
    const shieldOn = classifyModel ? await isShieldOn(userOrgId, userId) : false;
    const classifierIsLocal = shieldOn ? await isLocalModel(classifyModel) : false;
    if (!classifyModel || (shieldOn && !classifierIsLocal)) {
        const tier = tiers[heuristic.tier]?.modelId ? heuristic.tier : 'fast';
        log.info(`[Classifier] heuristic (${classifyModel ? 'privacy shield on, external classifier' : 'no classifier model'}): tier="${tier}" (${heuristic.reason})`);
        return { tier, method: 'heuristic', reason: heuristic.reason };
    }

    // Stage 4: LLM call, bounded in time and input size.
    try {
        const llmClient = require('./llmClient');
        const prompt = buildClassifierPrompt(availableTiers);
        const started = Date.now();
        const deadline = AbortSignal.timeout(LLM_DEADLINE_MS);
        /** @type {ReturnType<typeof setTimeout> | undefined} */
        let timer;
        // Not every adapter honours timeoutMs/signal, so the race is what
        // actually bounds the turn; the late answer is dropped.
        const result = await Promise.race([
            llmClient.chat(classifyModel, [
                { role: 'system', content: prompt },
                // The previous tier as one line of context: no earlier text leaves the turn.
                { role: 'user', content: `${prevTier ? `[context: previous tier=${prevTier}]\n` : ''}${truncateForLLM(msgText)}` },
            ], { maxTokens: 8, temperature: 0, reasoningEffort: 'none', budgetTokens: 0, timeoutMs: LLM_DEADLINE_MS, signal: deadline }),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(`no answer within ${LLM_DEADLINE_MS}ms`)), LLM_DEADLINE_MS);
            }),
        ]).finally(() => clearTimeout(timer));
        log.info(`[Classifier] llm answered in ${Date.now() - started}ms`);

        const raw = (result.content || '').trim().toLowerCase().replace(/[^a-z_]/g, '');
        let suggested = normaliseTierKey(raw, tiers);

        if (!suggested || !tiers[suggested]?.modelId) {
            const salvaged = extractTierWord(result.content, tiers);
            if (salvaged) suggested = normaliseTierKey(salvaged, tiers);
        }

        if (suggested && tiers[suggested]?.modelId) {
            // Shape only: the message is user content.
            log.info(`[Classifier] llm (model=${classifyModel}): tier="${suggested}" (${msgText.length} chars)`);
            const out = { tier: suggested, method: 'llm', reason: `LLM classified as ${suggested}` };
            cacheSet(cacheKey, { tier: out.tier, reason: out.reason });
            return out;
        }

        log.info(`[Classifier] LLM returned invalid tier (${raw.length} chars), falling back`);
    } catch (err) {
        log.info(`[Classifier] LLM failed: ${/** @type {Error} */ (err).message}, falling back to heuristic`);
    }

    // Stage 5: heuristic fallback (when LLM fails or returns garbage).
    // Cached too — otherwise a repeatedly-run step (e.g. inside a forEach)
    // with the same prompt re-hits the LLM and re-fails every iteration.
    const fallbackKey = normaliseTierKey(heuristic.tier, tiers);
    const fallbackTier = tiers[fallbackKey]?.modelId ? fallbackKey : 'fast';
    log.info(`[Classifier] heuristic fallback: tier="${fallbackTier}" (score=${heuristic.score}, ${heuristic.reason})`);
    cacheSet(cacheKey, { tier: fallbackTier, reason: heuristic.reason });
    return { tier: fallbackTier, method: 'heuristic', reason: heuristic.reason };
}

module.exports = {
    classifyPromptComplexity,
    classifyWithLLM,
    clearClassifierCache,
    normaliseTierKey,
    extractTierWord,
};

/** @typedef {import('./modelResolver').TierMap} TierMap */
