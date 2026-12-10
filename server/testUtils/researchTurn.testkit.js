// @typecheck
/**
 * A fake direct-chat turn and Investigate run for the tests of usecases/ai/directChat/research/.
 *
 *   const turn = fakeTurn();                       // the fields the research phase reads, events in turn.events
 *   const run = startRun(turn, { parallel: 1 }, { fast: roleModel('fast', 'm-fast', adapter) });
 *   const adapter = fakeAdapter([{ content: 'notes' }]);   // scripted adapter.chat replies, calls in adapter.calls
 *
 * Role models handed to startRun are cached on the run per tier, so no group or provider lookup runs.
 */

'use strict';

const { researchLimits } = require('../usecases/ai/directChat/research/researchLimits.mts');
const { createResearchRun } = require('../usecases/ai/directChat/research/researchRun.mts');

/** @typedef {import('../usecases/ai/directChat/research/researchRun.mts').ResearchTurn} ResearchTurn */
/** @typedef {import('../usecases/ai/directChat/research/researchRun.mts').ResearchRun} ResearchRun */
/** @typedef {import('../usecases/ai/directChat/research/researchModels.mts').RoleModel} RoleModel */
/** @typedef {import('../usecases/ai/directChat/research/researchRun.mts').TurnMessage} TurnMessage */
/** @typedef {{ model: string, messages: TurnMessage[], opts: Record<string, unknown> }} AdapterCall */
/** @typedef {(i: number, call: AdapterCall) => unknown} ReplyFn */
/** @typedef {{ event: string, data: Record<string, any> }} SentEvent */

/** @param {string} name */
function tool(name) {
    return { type: 'function', function: { name, description: name, parameters: { type: 'object', properties: {} } } };
}

/**
 * Scripted adapter.chat replies, in order; a function reply is called with the call; an Error is thrown.
 * @param {Array<unknown> | ((i: number, call: { model: string, messages: any[], opts: any }) => unknown)} replies
 */
function fakeAdapter(replies) {
    /** @type {AdapterCall[]} */
    const calls = [];
    const queue = Array.isArray(replies) ? [...replies] : null;
    return {
        calls,
        /** @param {unknown} _key @param {string} _url @param {string} model @param {TurnMessage[]} messages @param {Record<string, unknown>} opts */
        async chat(_key, _url, model, messages, opts) {
            const call = { model, messages: JSON.parse(JSON.stringify(messages)), opts };
            calls.push(call);
            const reply = queue ? queue.shift() : /** @type {ReplyFn} */ (replies)(calls.length - 1, call);
            const value = await reply;
            if (value instanceof Error) throw value;
            return value ?? { content: '' };
        },
    };
}

/** @param {string} tier @param {string} modelId @param {unknown} adapter */
function roleModel(tier, modelId, adapter) {
    return { tier, modelId, adapter, config: { providerType: 'test' }, apiKey: 'k', apiUrl: '', options: { maxTokens: 8000, temperature: 0.2 } };
}

/** @param {Record<string, any>} [over] */
function fakeTurn(over = {}) {
    /** @type {SentEvent[]} */
    const events = [];
    const volatileMessage = { role: 'system', content: 'Now: today' };
    const turn = {
        req: { session: {} },
        res: { writableEnded: false, end() { this.writableEnded = true; } },
        events,
        /** @param {string} event @param {Record<string, any>} data */
        send(event, data) { events.push({ event, data }); },
        clientAbort: new AbortController(), clientGone: false,
        userId: 'u1', userOrgId: 'org1', userOrgForTiers: 'org1', message: 'What is the VAT rate?', convId: null, piiTokenMap: null,
        resolvedTier: 'swarm', modelId: 'm-swarm', adapter: fakeAdapter([]), config: { providerType: 'test' }, apiKey: 'k', apiUrl: '',
        tiers: { fast: { modelId: 'm-fast' }, thinking: { modelId: 'm-thinking' }, deep_thinking: { modelId: 'm-deep' }, swarm: { modelId: 'm-swarm' } },
        timezone: 'Europe/Amsterdam',
        directChatTools: ['agent_search', 'read_url', 'kb_search', 'ask_user', 'show_ui'].map(tool),
        messages: [{ role: 'system', content: 'sys' }, volatileMessage, { role: 'user', content: 'What is the VAT rate?' }],
        volatileMessage, chatOptions: /** @type {Record<string, any>} */ ({ maxTokens: 4000, previousResponseId: 'resp-1' }),
        resolvedHistory: [], formAnswers: null, askFormUi: false, askForm: /** @type {unknown} */ (null),
        attachments: [], persistedAttachments: [], webSearches: /** @type {any[]} */ ([]), fullContent: '',
        research: /** @type {ResearchRun | null} */ (null), lastResponseId: /** @type {string | null} */ ('resp-1'),
        ...over,
    };
    return turn;
}

/** @param {Record<string, any>} [over] */
function limits(over = {}) {
    const base = researchLimits();
    return { ...base, ...over, tiers: { ...base.tiers, ...(over.tiers || {}) } };
}

/**
 * The run on the turn, with role models cached per tier (fast, thinking, deep_thinking, ...).
 * @param {ReturnType<typeof fakeTurn>} turn @param {Record<string, any>} [over] @param {Record<string, RoleModel>} [models]
 */
function startRun(turn, over = {}, models = {}) {
    const released = { count: 0 };
    const run = createResearchRun(/** @type {ResearchTurn} */ (/** @type {unknown} */ (turn)), limits(over), () => { released.count++; });
    for (const [tier, model] of Object.entries(models)) run.models.set(tier, Promise.resolve(/** @type {RoleModel} */ (model)));
    turn.research = run;
    return Object.assign(run, { released });
}

/** The names of the events a turn sent, in order. @param {ReturnType<typeof fakeTurn>} turn */
const eventNames = (turn) => turn.events.map((e) => e.event);

/**
 * The usage rows the run writes, caught instead of stored (stores/usageStore logUsage, swapped on the module object).
 * Call the returned `restore` in an `after`.
 */
function captureUsage() {
    const usageStore = require('../stores/usageStore');
    /** @type {Array<Record<string, any>>} */
    const rows = [];
    const original = usageStore.logUsage;
    usageStore.logUsage = async (/** @type {Record<string, any>} */ row) => { rows.push(row); return null; };
    return { rows, restore() { usageStore.logUsage = original; } };
}

module.exports = { tool, fakeAdapter, roleModel, fakeTurn, limits, startRun, eventNames, captureUsage };
