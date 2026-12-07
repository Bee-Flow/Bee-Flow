// @typecheck
/**
 * Turn a spoken-language brief into a cowork spec.
 *
 * The Work composer is one box: the user types "elke ochtend een goede morgen,
 * en zorg dat ik positief begin" and expects Bee Flow to work out that this is
 * a daily 08:00 job and to write a proper instruction for the runner. This
 * module does that — one LLM call, then a normaliser that refuses to trust any
 * of it blindly.
 *
 * The normaliser is the important half and is pure, so it can be tested
 * without a model. Nothing the model returns reaches the database unchecked:
 *
 *   - repeatInterval / daysOfWeek / timeOfDay are whitelisted, not parsed.
 *   - title and prompt fall back to the user's own words rather than to
 *     something invented.
 *   - agentId is only honoured when the brief genuinely points at that agent.
 *     A model that "helpfully" assigns the user's Invoice agent to a
 *     good-morning greeting would silently run every future greeting through
 *     that agent's prompt, skills and connected apps — so the agent must be
 *     named in the brief, or the model must quote the words that chose it and
 *     that quote must actually appear in the brief.
 */

'use strict';

const { parseJsonObject } = require('../meetingNotes/llmJson');
const log = require('../../telemetry/log');
const { usageLogFields } = require('../providers/usageNormalizer');
const { bestEffort } = require('../../utils/bestEffort');

const VALID_REPEAT_INTERVALS = new Set([
    'hourly', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly',
]);
const VALID_DOW_TOKENS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const MAX_PROMPT = 4000;

// ── Prompt (./coworkComposePrompt.mts) ─────────────────

const { buildComposePrompt, MAX_TITLE } = require('./coworkComposePrompt.mts');

// ── Normalising ─────────────────────────────────────────

/** @param {unknown} s */
function normaliseWhitespace(s) {
    return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * @param {unknown} value
 * @param {number} max
 */
function cleanText(value, max) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
    if (!trimmed) return null;
    return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed;
}

/**
 * First sentence / clause of the brief, as a last-resort title.
 * @param {string} [brief]
 */
function titleFromBrief(brief) {
    const flat = String(brief || '').replace(/\s+/g, ' ').trim();
    if (!flat) return 'Cowork';
    const cut = flat.split(/[.!?\n]/)[0].trim() || flat;
    return cut.length > MAX_TITLE ? `${cut.slice(0, MAX_TITLE - 1).trimEnd()}…` : cut;
}

/**
 * Decide whether the model's agent pick reflects a real instruction.
 *
 * Two independent ways to qualify, because either one on its own is solid
 * evidence and requiring both would reject legitimate picks:
 *   1. the agent's own name occurs in the brief, or
 *   2. the model quoted words that genuinely occur in the brief.
 * Anything else — including a confident-sounding model with no textual
 * support — is dropped.
 */
/**
 * @typedef {{ agentId?: string, agentQuote?: string, repeatInterval?: string, daysOfWeek?: unknown, startsOn?: unknown,
 *   clarification?: {question?: string, options?: unknown[]}, delivery?: {quote?: string, to?: unknown[]}, missingTarget?: string, firstRunDate?: string, oneOff?: string, timeOfDay?: string, timeIsSuggested?: boolean, title?: string, prompt?: string }} ModelSpec
 *   what the model replied; every field is untrusted
 */
/**
 * @typedef {{ brief?: string, agents?: { id: string, name?: string, description?: string }[] }} ComposeOpts
 */

/**
 * @param {ModelSpec|null} raw
 * @param {ComposeOpts} opts
 */
function resolveAgent(raw, { brief, agents }) {
    const wanted = typeof raw?.agentId === 'string' ? raw.agentId.trim() : '';
    if (!wanted) return { agentId: null, agentReason: null };

    const agent = agents.find(a => a.id === wanted);
    if (!agent) return { agentId: null, agentReason: null };
    const agentName = agent.name || agent.id;

    const haystack = normaliseWhitespace(brief);
    const name = normaliseWhitespace(agent.name);
    if (name && haystack.includes(name)) {
        return { agentId: agent.id, agentReason: `You named ${agent.name}.`, agentName };
    }

    const quote = typeof raw.agentQuote === 'string' ? normaliseWhitespace(raw.agentQuote) : '';
    if (quote && quote.length >= 3 && haystack.includes(quote)) {
        return { agentId: agent.id, agentReason: `Matched “${raw.agentQuote.trim()}”.`, agentName };
    }

    // Model wanted an agent but nothing in the brief supports it.
    return { agentId: null, agentReason: null };
}

/** @param {unknown} value */
function normaliseDays(value) {
    if (!Array.isArray(value)) return null;
    const tokens = value
        .map(v => String(v).toLowerCase().slice(0, 3))
        .filter(v => VALID_DOW_TOKENS.includes(v));
    if (tokens.length === 0) return null;
    const unique = Array.from(new Set(tokens));
    // Keep calendar order so the UI and the runner read the same way.
    return VALID_DOW_TOKENS.filter(d => unique.includes(d));
}

/** @param {ModelSpec} spec @param {string} brief */
function deliveryOf(spec, brief) {
    const quote = spec.delivery?.quote;
    if (typeof quote !== 'string' || !quote.trim() || !brief.includes(quote.trim())) return null;
    const addresses = new Set((quote.match(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi) || []).map(value => value.toLowerCase()));
    const to = Array.isArray(spec.delivery.to) ? spec.delivery.to.filter(value =>
        typeof value === 'string' && (value === 'me' || addresses.has(value.toLowerCase()))) : [];
    return { quote: quote.trim(), to };
}

/** Keep a model's question and suggestions as display data until the owner answers.
 * @param {ModelSpec['clarification']} value */
function clarificationFields(value) {
    const question = cleanText(value?.question, 240);
    if (!question) return {};
    const options = Array.isArray(value.options) ? value.options
        .map(item => typeof item === 'string' ? item.trim() : '')
        .filter(item => item && item.length <= 160) : [];
    return { clarification: { question, options: [...new Set(options)].slice(0, 2) } };
}

/** @param {ModelSpec} spec @param {string} brief */
function destinationFields(spec, brief) {
    const delivery = deliveryOf(spec, String(brief || ''));
    const needsTarget = ['folder', 'table'].includes(spec.missingTarget) || (delivery && spec.missingTarget === 'recipient');
    return { ...(delivery ? { delivery } : {}), ...(needsTarget ? { missingTarget: spec.missingTarget } : {}) };
}

/** @param {unknown} value */
function calendarDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const parsed = new Date(value + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

/** Schedule details the orb can use without asking twice.
 * @param {ModelSpec} obj @param {string|null} repeatInterval @param {boolean} runOnce @param {string|null} timeOfDay */
function scheduleDetails(obj, repeatInterval, runOnce, timeOfDay) {
    const calendarSchedule = runOnce || ['monthly', 'quarterly', 'yearly'].includes(repeatInterval ?? '');
    const firstRunDate = calendarSchedule ? calendarDate(obj.firstRunDate) : null;
    return {
        ...(firstRunDate ? { firstRunDate } : {}),
        ...(runOnce && (obj.oneOff === 'now' || obj.oneOff === 'scheduled') ? { oneOff: obj.oneOff } : {}),
        ...(timeOfDay && obj.timeIsSuggested === true ? { timeIsSuggested: true } : {}),
    };
}

/** @type {{ repeatInterval: string | null, daysOfWeek: string[] | null, timeOfDay: string | null }} */
const NO_CLOCK = { repeatInterval: null, daysOfWeek: null, timeOfDay: null };

/**
 * The clock of a reply, whitelisted rather than parsed.
 * @param {ModelSpec} obj
 */
function clockOf(obj) {
    const repeatInterval = typeof obj.repeatInterval === 'string' && VALID_REPEAT_INTERVALS.has(obj.repeatInterval) ? obj.repeatInterval : null;
    const timeOfDay = typeof obj.timeOfDay === 'string' && TIME_RE.test(obj.timeOfDay.trim()) ? obj.timeOfDay.trim() : null;
    return { repeatInterval, daysOfWeek: normaliseDays(obj.daysOfWeek), timeOfDay };
}

/**
 * Coerce one model reply into a spec that is safe to persist.
 * Pure — no model, no DB. `raw` may be null (model failed entirely).
 * @param {ModelSpec|null} raw
 * @param {ComposeOpts} [opts]
 */
function normaliseSpec(raw, /** @type {{brief?: any, agents?: any[]}} */ { brief, agents = [] } = {}) {
    const obj = raw && typeof raw === 'object' ? raw : {};
    // A start on each new mail has no clock: whatever the model said about one is dropped.
    const onMail = obj.startsOn === 'new_mail';
    const { repeatInterval, daysOfWeek, timeOfDay } = onMail ? NO_CLOCK : clockOf(obj);

    // runOnce is advisory; the absence of a repeat is what actually decides it,
    // so a model that says runOnce:false while giving no interval still gets a
    // one-off rather than a schedule that never repeats but claims it does.
    const runOnce = !onMail && !repeatInterval && !daysOfWeek;
    const { agentId, agentReason, agentName } = resolveAgent(obj, { brief, agents });

    return {
        ...clarificationFields(obj.clarification),
        ...destinationFields(obj, brief),
        ...(onMail ? { startsOn: 'new_mail' } : scheduleDetails(obj, repeatInterval, runOnce, timeOfDay)),
        title: cleanText(obj.title, MAX_TITLE) || titleFromBrief(brief),
        prompt: cleanText(obj.prompt, MAX_PROMPT) || String(brief || '').trim(),
        repeatInterval,
        daysOfWeek,
        timeOfDay,
        runOnce,
        agentId,
        agentReason,
        ...(agentName ? { agentName } : {}),
    };
}

/**
 * The spec used when the model is unavailable — the user's own words, run once.
 * @param {string} brief
 */
function fallbackSpec(brief) {
    return normaliseSpec(null, { brief, agents: [] });
}

/** Collect the same provider output used for billing and final action validation while publishing text as it arrives.
 * @param {(onEvent:(event:string,data:{error?:string,text?:string})=>void)=>Promise<unknown>} run
 * @param {{onText:(raw:string)=>void,signal:AbortSignal}} stream */
async function streamCoworkTurn(run, stream) {
    let content = '';
    let usage = {};
    await run((event, data) => {
        if (event === 'error') throw new Error(data.error || 'Model stream failed');
        if (event === 'done') usage = data;
        if (event === 'text' && data.text) {
            content += data.text;
            stream.onText(content);
        }
    });
    return { content, usage };
}

// The composer's answer is a short JSON spec (title, prompt, schedule): a small
// cap keeps a runaway answer cheap there.
const COWORK_COMPOSE_MAX_TOKENS = 1500;
// The least a Cowork turn that writes for the owner (a mail draft, a plan, a
// summary) may answer, whatever its tier.
const COWORK_MIN_MAX_TOKENS = 8192;

/**
 * How long a Cowork turn may answer: the owner's tier cap as the admin set it
 * (getTierConfig), at least COWORK_MIN_MAX_TOKENS, within the model's ceiling
 * (core/llm/outputBudget.mts).
 * @param {string} tier
 * @param {string} modelId
 * @param {{ userOrgId?: string|null, userId?: string|null }} who
 * @returns {Promise<number>}
 */
async function coworkOutputBudget(tier, modelId, { userOrgId = null, userId = null } = {}) {
    const resolver = require('../llm/modelResolver');
    /** @type {number | undefined} */
    let stored;
    if (typeof resolver.getTierConfig === 'function') {
        try {
            stored = (await resolver.getTierConfig(tier, { userOrgId, userId }))?.maxTokens;
        } catch (e) { log.warn(`[Cowork] tier ${tier} unreadable, its default cap applies: ${/** @type {Error} */ (e).message}`); }
    }
    /** @type {Record<string, { maxTokens?: number } | undefined>} */
    const defaults = resolver.TIER_DEFAULTS || {};
    const cap = stored ?? defaults[tier]?.maxTokens ?? defaults.fast?.maxTokens ?? COWORK_MIN_MAX_TOKENS;
    const { outputBudget } = require('../llm/outputBudget.mts');
    return outputBudget(modelId, cap, { floor: COWORK_MIN_MAX_TOKENS });
}

/** One tool-free Cowork model turn with the owner's tier, input shield and usage accounting.
 * `maxTokens` fixes the cap (the composer); without it the owner's tier decides (coworkOutputBudget).
 * @param {{messages: {role: string, content: string}[], tier: string, userId: string|null, userOrgId: string|null, source: string, stream?: {onText:(raw:string)=>void,signal:AbortSignal}, maxTokens?: number}} options
 */
async function coworkTextTurn({ messages, tier, userId, userOrgId, source, stream, maxTokens }) {
    const { resolveModelForTier } = require('../llm/modelResolver');
    const { getProviderForModel } = require('../aiAgent');
    const { getAdapter } = require('../providers/index');

    // Same rule as the runner: the composer writes the brief FROM the
    // user's own words, so it resolves its model under that user's org —
    // EU overrides and org custom tiers included.
    const modelId = await resolveModelForTier(`tier:${tier}`, { userOrgId, userId });
    if (!modelId) throw new Error(`no model for tier ${tier}`);
    const config = await getProviderForModel(modelId);
    const adapter = getAdapter(config.providerType, config.url);
    if (typeof adapter?.chat !== 'function') throw new Error('adapter has no chat()');


    // A refusal or fail-closed outage must stop the outbound model call.
    await require('./coworkShield').applyCoworkShieldToInput({
        orgId: userOrgId,
        userId,
        messages,
    });

    const callStart = Date.now();
    const options = {
        maxTokens: maxTokens ?? await coworkOutputBudget(tier, modelId, { userOrgId, userId }),
        // Deterministic: the same brief should not schedule differently on
        // two tries.
        temperature: 0,
    };
    const args = /** @type {const} */ ([config.apiKey, config.url, modelId, messages]);
    const response = stream && typeof adapter.stream === 'function'
        ? await streamCoworkTurn(onEvent => adapter.stream(...args, { ...options, signal: stream.signal }, onEvent), stream)
        : await adapter.chat(...args, options);

    // Bill the owner for the model turn, including a response the caller cannot use.
    try {
        const usage = response?.usage || {};
        require('../../stores/usageStore').logUsage({
            user_id: userId || null,
            organization_id: userOrgId || null,
            agent_type: 'cowork',
            model: modelId,
            source,
            ...usageLogFields(usage),
            duration_ms: Date.now() - callStart,
        }).catch((e) => bestEffort('core/cowork/coworkCompose:composeCowork', e));
    } catch (err) { bestEffort('core/cowork/coworkCompose:composeCowork#2', err); /* bookkeeping only */ }

    return response?.content || '';
}

// ── The model call ──────────────────────────────────────

/**
 * @param {{ brief?: string, agents?: { id: string, name?: string, description?: string }[], timezone?: string, tier?: string, userId?: string | null, userOrgId?: string | null }} opts
 */
async function composeCowork({ brief, agents = [], timezone = 'Europe/Amsterdam', tier = 'fast', userId = null, userOrgId = null }) {
    const text = String(brief || '').trim();
    if (!text) return { ...fallbackSpec(''), composed: false };

    /** @type {string} */
    let nowLabel;
    try {
        nowLabel = new Date().toLocaleString('en-US', {
            timeZone: timezone,
            weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
            hour: '2-digit', minute: '2-digit', hour12: false,
        });
    } catch (_) {
        nowLabel = new Date().toISOString();
    }

    try {
        const answer = await coworkTextTurn({ tier, userId, userOrgId, source: 'cowork_compose', maxTokens: COWORK_COMPOSE_MAX_TOKENS, messages: [
            { role: 'system', content: buildComposePrompt({ agents, timezone, nowLabel }) },
            { role: 'user', content: text },
        ] });
        const parsed = parseJsonObject(answer);
        if (!parsed?.value) throw new Error('model returned no JSON object');
        return { ...normaliseSpec(parsed.value, { brief: text, agents }), composed: true };
    } catch (err) {
        // Never block the user's work on the composer: fall back to their own
        // words as a one-off, which is exactly what they get without the
        // composer.
        log.warn(`[CoworkCompose] falling back to the raw brief: ${/** @type {Error} */ (err).message}`);
        return { ...fallbackSpec(text), composed: false };
    }
}

module.exports = {
    composeCowork,
    coworkTextTurn,
    coworkOutputBudget,
    normaliseSpec,
    fallbackSpec,
    buildComposePrompt,
    titleFromBrief,
    VALID_REPEAT_INTERVALS,
    VALID_DOW_TOKENS,
};
