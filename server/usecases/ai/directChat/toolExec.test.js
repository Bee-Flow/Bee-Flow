/**
 * DB-free tests for the direct-chat tool-execution core (H7 extraction).
 *
 * All external dependencies are stubbed via installResolveStub BEFORE the
 * first require of ./toolExec — the real configStore fires initDB() at load,
 * so the stub map is load-bearing, not a convenience. Keys are the require
 * strings exactly as written in toolExec.js.
 */

const test = require('node:test');
const assert = require('node:assert');

const { installResolveStub } = require('../../../testUtils/stubRequire');

// ── Mutable stub holders (reset per test) ───────────────────────────
const dispatcher = { calls: [], impl: async () => ({ ok: 1 }) };
const configHolder = { calls: [], impl: async () => null };
const guardrails = { rows: [] };
const usage = { rows: [] };
const activity = { rows: [] };
const pii = { impl: async () => ({ hasPii: false, entities: [] }) };
const dlp = { map: {} };
const untok = { calls: [], impl: null };

function resetStubs() {
    dispatcher.calls = [];
    dispatcher.impl = async () => ({ ok: 1 });
    configHolder.calls = [];
    configHolder.impl = async () => null;
    guardrails.rows = [];
    usage.rows = [];
    activity.rows = [];
    pii.impl = async () => ({ hasPii: false, entities: [] });
    dlp.map = {};
    untok.calls = [];
    untok.impl = null;
    Object.assign(kinds, { builder: null, db: null, plan: null, integration: null, usageThrows: false, egressThrows: false, calls: [], marked: [], egress: [] });
}

// Whether the document tools answer (off: every other test's tools are not document tools).
const documentTools = { on: false, hiddenCopies: new Set() };
// The other tool kinds and collaborators the golden cases steer (off: null / false).
const kinds = { builder: null, db: null, plan: null, integration: null, usageThrows: false, egressThrows: false, calls: [], marked: [], egress: [] };

const restore = installResolveStub({
    '../../../core/privacy/guardrails': {
        checkRegexPatterns: (q) => (/BLOCKME/.test(q) ? [{ ruleName: 'test-rule' }] : []),
    },
    '../../../core/tools/toolDisclosure': { LOAD_TOOLS_TOOL_NAME: 'load_tools' },
    '../../../core/tools/sessionSkillRuntime': {
        ACTIVATE_SESSION_SKILL_TOOL_NAME: 'activate_session_skill',
        COMPLETE_SESSION_SKILL_TOOL_NAME: 'complete_session_skill',
    },
    '../../../core/tools/toolDispatcher': {
        executeTool: (name, args, opts) => {
            dispatcher.calls.push({ name, args, opts });
            return dispatcher.impl(name, args, opts);
        },
    },
    '../../../core/http/outboundProbe': {
        runWithProbe: async (fn) => ({ result: await fn(), probe: { probed: true } }),
        markLocal: (label) => { kinds.marked.push(label); },
    },
    '../../../core/integrations/integrationToolMap': { resolveIntegration: () => kinds.integration },
    '../../../integrations/webpageBuilderTools': {
        isBuilderTool: (name) => !!kinds.builder && name === 'write_webpage',
        executeBuilderTool: async (name, args, bctx) => { kinds.calls.push(['builder', name, args, bctx]); return kinds.builder || { result: {} }; },
    },
    // Stubbed for the same reason as its webpage sibling: the real module
    // requires documentStore, which fires initDB() at require time. A DB-free
    // test that pulls that in hangs on pool retries instead of failing.
    '../../../integrations/documentBuilderTools': {
        isDocumentTool: (name) => documentTools.on && /^(create_document|document_(read|write|edit)|template_fill_set_values|sheet_(find|replace|query))$/.test(name),
        executeDocumentTool: async (_n, args, dctx) => { documentTools.lastCtx = dctx; documentTools.lastArgs = args; return documentTools.result || { documentId: 'd1', name: 'Plan', url: '/app/studio/documents/d1' }; },
    },
    '../../../integrations/webpageDbTools': {
        isDbTool: (name) => !!kinds.db && name === 'webpage_db_exec',
        executeDbTool: async (name, args, dctx) => { kinds.calls.push(['db', name, args, dctx]); return kinds.db === 'nothing' ? undefined : (kinds.db || {}); },
    },
    '../../../integrations/webpagePlanTool': { executeProposeWebpagePlan: (args) => { kinds.calls.push(['plan', args]); return kinds.plan || {}; } },
    '../../../core/dlp/applyTokenMapToOutbound': {
        untokeniseToolArgs: (args, map) => {
            untok.calls.push({ args, map });
            return untok.impl ? untok.impl(args, map) : require('../../../core/dlp/applyTokenMapToOutbound.js').untokeniseToolArgs(args, map);
        },
    },
    '../../../stores/guardrailEventStore': {
        logGuardrailEvent: (row) => {
            guardrails.rows.push(row);
            return Promise.resolve();
        },
    },
    '../../../stores/configStore': {
        getConfig: (key) => {
            configHolder.calls.push(key);
            return configHolder.impl(key);
        },
    },
    '../../../core/dlp/dlpRunner': {
        getConversationTokenMap: () => dlp.map,
    },
    '../../../core/privacy/piiDetection': {
        detectPii: (...a) => pii.impl(...a),
        restoreTokens: require('../../../utils/piiTokenRestore').restoreTokens,
    },
    '../../../stores/usageStore': {
        logUsage: async (row) => { if (kinds.usageThrows) throw new Error('usage table down'); usage.rows.push(row); },
    },
    '../../../stores/integrationActivityStore': {
        logIntegrationActivity: (row) => {
            activity.rows.push(row);
            return Promise.resolve();
        },
    },
    // Which documents are a chat's hidden analysis copy (./analysisCopyBeside.mts asks after a sheet write).
    '../../../stores/documentStore': { libraryFiles: { isHiddenChatCopy: async (id) => documentTools.hiddenCopies.has(id) } },
    // core/privacy/orgShield's own config store (the tool block-list gate
    // loads orgShield for classifyToolClass / isBlockedForTool).
    '../../stores/configStore': { getConfig: async () => null, setConfig: async () => true, getAllConfig: async () => ({}) },
});

const {
    executeDirectChatToolCall,
    makeStreamCallback,
    makeTierToolParamsGetter,
    compactToolResultForLLM,
} = require('./toolExec');

test.after(() => restore());
test.beforeEach(() => resetStubs());

// ── Fixtures ─────────────────────────────────────────────────────────
function mkCtx(overrides = {}) {
    const events = [];
    const state = {
        activated: [],
        completed: [],
        rounds: 3,
        model: 'model-1',
        planProposed: false,
        images: [],
        swapCalls: 0,
        completeCalls: [],
    };
    const stubStore = { getConfig: (key) => { configHolder.calls.push(key); return configHolder.impl(key); } };
    const ctx = {
        streamed: false,
        userAuth: { token: 'ua' },
        convId: 'conv-1',
        resolvedTier: 'fast',
        userOrgId: 'org-1',
        userId: 'user-1',
        n8nOrgId: 'org-n8n',
        req: { session: { user: { id: 'user-1' } } },
        regexConfig: null,
        webSearchGuardPiiCategories: null,
        webSearchGuardEnabled: false,
        imageGenSettings: { ig: 1 },
        nanoBananaSettings: { nb: 1 },
        attachments: [],
        sessionSkills: [{ id: 's1' }],
        timezone: 'Europe/Amsterdam',
        webpageBuilderReadSlots: {},
        collectedToolHistory: [],
        getModelId: () => state.model,
        getActivatedSessionSkillIds: () => state.activated,
        setActivatedSessionSkillIds: (ids) => { state.activated = ids; },
        getCompletedSessionSkillIds: () => state.completed,
        getRoundsInCurrentStep: () => state.rounds,
        setRoundsInCurrentStep: (n) => { state.rounds = n; },
        markWebpagePlanProposed: () => { state.planProposed = true; },
        onImageGenerated: (d) => state.images.push(d),
        send: (type, data) => events.push([type, data]),
        applyLoadTools: (args) => ({ loaded: args }),
        swapModelForActiveStage: async () => { state.swapCalls++; },
        handleSessionSkillCompleteResult: (args, res) => state.completeCalls.push([args, res]),
        getTierToolParams: makeTierToolParamsGetter(stubStore),
        ...overrides,
    };
    return { ctx, events, state };
}

function mkToolCall(name, args = {}, id = 'tc-1') {
    return { id, function: { name, arguments: JSON.stringify(args) } };
}

// ── T1: regex guard blocks agent_search ─────────────────────────────
test('T1 regex guard blocks agent_search: exact events, audit row, no dispatch', async () => {
    const { ctx, events } = mkCtx({
        regexConfig: { enabled: true, rulesWithNames: [{ r: 1 }] },
    });
    const out = await executeDirectChatToolCall(mkToolCall('agent_search', { query: 'BLOCKME x' }), ctx);

    assert.deepStrictEqual(out, {
        role: 'tool',
        tool_call_id: 'tc-1',
        content: JSON.stringify({ error: 'Web search blocked — query violates content policy. Please rephrase.' }),
    });
    assert.deepStrictEqual(events, [
        ['tool_start', { name: 'agent_search', args: { query: 'BLOCKME x' } }],
        ['tool_end', { name: 'agent_search', result: '[Web search blocked — query violates content policy]' }],
    ]);
    assert.strictEqual(guardrails.rows.length, 1);
    assert.deepStrictEqual(guardrails.rows[0], {
        organization_id: 'org-1',
        user_id: 'user-1',
        conversation_id: 'conv-1',
        violation_type: 'regex',
        violation_categories: 'test-rule',
        direction: 'input',
        action_taken: 'search_blocked',
        source: 'direct',
        model: 'model-1',
    });
    assert.strictEqual(dispatcher.calls.length, 0);
    assert.strictEqual(usage.rows.length, 0);
    assert.deepStrictEqual(ctx.collectedToolHistory, []);
});

// ── T2: PII guard blocks when webSearchGuardEnabled ─────────────────
test('T2 PII guard blocks agent_search when enabled', async () => {
    pii.impl = async () => ({ hasPii: true, entities: [{ label: 'Email' }, { label: 'Email' }] });
    const { ctx, events } = mkCtx({
        webSearchGuardPiiCategories: ['Person', 'Email'],
        webSearchGuardEnabled: true,
    });
    const out = await executeDirectChatToolCall(mkToolCall('agent_search', { query: 'find a@b.c' }), ctx);

    assert.deepStrictEqual(out, {
        role: 'tool',
        tool_call_id: 'tc-1',
        content: JSON.stringify({ error: 'Web search blocked — query contains sensitive personal information (Email). Please rephrase without PII.' }),
    });
    assert.deepStrictEqual(events[1], ['tool_end', { name: 'agent_search', result: '[Web search blocked — query contains sensitive information (Email)]' }]);
    assert.strictEqual(guardrails.rows.length, 1);
    assert.strictEqual(guardrails.rows[0].violation_type, 'pii');
    assert.strictEqual(guardrails.rows[0].action_taken, 'search_blocked');
    assert.strictEqual(guardrails.rows[0].violation_categories, 'Email');
    assert.strictEqual(dispatcher.calls.length, 0);
});

// ── T3: PII monitor-only when guard disabled ────────────────────────
test('T3 PII monitor-only: audit row pii_detected, dispatch still runs', async () => {
    pii.impl = async () => ({ hasPii: true, entities: [{ label: 'Person' }] });
    const { ctx, events } = mkCtx({
        webSearchGuardPiiCategories: ['Person'],
        webSearchGuardEnabled: false,
    });
    dispatcher.impl = async () => ({ found: true });
    await executeDirectChatToolCall(mkToolCall('agent_search', { query: 'find jan' }), ctx);

    assert.strictEqual(guardrails.rows.length, 1);
    assert.strictEqual(guardrails.rows[0].action_taken, 'pii_detected');
    assert.strictEqual(dispatcher.calls.length, 1);
    assert.deepStrictEqual(events[events.length - 1], ['tool_end', { name: 'agent_search', result: { found: true }, effect: 'reads' }]);
});

test('search and URL tools receive mapped values unless the tool policy refuses the call', async () => {
    const url = 'https://example.org/article';
    const email = 'a@example.org';
    dlp.map = { '[organization_29]': 'Example Company', '[email_1]': email, '[url_89]': url };
    const { ctx } = mkCtx();
    await executeDirectChatToolCall(mkToolCall('agent_search', { query: '[organization_29] [email_1] [unknown_7]' }), ctx);
    assert.equal(dispatcher.calls[0].args.query, 'Example Company a@example.org [unknown_7]');
    await executeDirectChatToolCall(mkToolCall('read_url', { url: '[url_89]', find: '[email_1]' }), ctx);
    assert.deepEqual(dispatcher.calls[1].args, { url, find: email });

    pii.impl = async text => ({ hasPii: text.includes(email), entities: [{ label: 'Email' }] });
    const blocked = mkCtx({ webSearchGuardEnabled: true, webSearchGuardPiiCategories: ['Email'] });
    const refusal = await executeDirectChatToolCall(mkToolCall('agent_search', { query: '[email_1]' }), blocked.ctx);
    assert.match(refusal.content, /Web search blocked/);
    assert.equal(dispatcher.calls.length, 2);
});

test('a turn without a stored conversation restores its tools\' arguments from the turn\'s own values', async () => {
    dlp.map = {};
    const { ctx } = mkCtx({ convId: null, turnTokenMap: () => ({ '[organization_3]': 'Example Company' }) });
    await executeDirectChatToolCall(mkToolCall('agent_search', { query: '[organization_3] news' }), ctx);
    assert.equal(dispatcher.calls[0].args.query, 'Example Company news');
    // A stored conversation keeps reading its own map, as before.
    dlp.map = { '[organization_3]': 'Stored Company' };
    const stored = mkCtx({ turnTokenMap: () => ({ '[organization_3]': 'Example Company' }) });
    await executeDirectChatToolCall(mkToolCall('agent_search', { query: '[organization_3] news' }), stored.ctx);
    assert.equal(dispatcher.calls[1].args.query, 'Stored Company news');
});

// ── The public list in the Web Search Guard ─────────────────────────
// The detector stand-in answers with what the guard hands over for a search
// query that names companies: the bare name, as an organisation.
const spansIn = (spans) => async (text, categories) => {
    const entities = spans
        .filter(([value, category]) => String(text).includes(value) && categories.includes(category))
        .map(([value, category]) => ({ text: value, category, label: category }));
    return { hasPii: entities.length > 0, entities };
};
const SEARCH_GUARD = { webSearchGuardEnabled: true, webSearchGuardPiiCategories: ['Organization', 'Person', 'Email'] };
const SHIELD_NO_TOOL_LISTS = {
    enabled: true, privacyAction: 'redact', piiAllowPublicOrgs: true,
    toolPiiPolicy: { external: { blockCategories: [] }, internal: { blockCategories: [] } },
};

test('a web search keeps the names of well-known public companies and runs, with no audit row', async () => {
    pii.impl = spansIn([['Google', 'Organization'], ['OpenAI', 'Organization']]);
    const { ctx } = mkCtx({ ...SEARCH_GUARD, orgShield: SHIELD_NO_TOOL_LISTS });
    await executeDirectChatToolCall(mkToolCall('agent_search', { query: 'Google and OpenAI latest models' }), ctx);
    assert.equal(dispatcher.calls.length, 1);
    assert.equal(dispatcher.calls[0].args.query, 'Google and OpenAI latest models');
    assert.deepEqual(guardrails.rows, []);
});

test('the Web Search Guard still blocks what is not on the public list', async () => {
    const cases = [
        ['Dekker Techniek', 'Organization', 'Organization'],
        ['Dirk', 'Person', 'Person'],
        ['jan@google.com', 'Email', 'Email'],
        ['Google Advies BV', 'Organization', 'Organization'],
        ['Googles', 'Organization', 'Organization'],
    ];
    for (const [value, category, label] of cases) {
        guardrails.rows = [];
        pii.impl = spansIn([['Google', 'Organization'], [value, category]]);
        const { ctx } = mkCtx({ ...SEARCH_GUARD, orgShield: SHIELD_NO_TOOL_LISTS });
        const out = await executeDirectChatToolCall(mkToolCall('agent_search', { query: `Google and ${value} news` }), ctx);
        assert.match(out.content, /Web search blocked/, value);
        assert.equal(guardrails.rows[0].violation_categories, label, 'the audit row names what was held, not the public name');
    }
    assert.equal(dispatcher.calls.length, 0);
});

test('with the public list switched off, or without the shield settings, the Web Search Guard blocks a public company as before', async () => {
    pii.impl = spansIn([['Google', 'Organization']]);
    for (const orgShield of [{ ...SHIELD_NO_TOOL_LISTS, piiAllowPublicOrgs: false }, undefined]) {
        const { ctx } = mkCtx({ ...SEARCH_GUARD, orgShield });
        const out = await executeDirectChatToolCall(mkToolCall('agent_search', { query: 'Google news' }), ctx);
        assert.match(out.content, /Web search blocked/);
    }
    assert.equal(dispatcher.calls.length, 0);
});

test('a monitored search writes no audit row for a public company', async () => {
    pii.impl = spansIn([['Google', 'Organization']]);
    const { ctx } = mkCtx({ webSearchGuardEnabled: false, webSearchGuardPiiCategories: ['Organization'], orgShield: SHIELD_NO_TOOL_LISTS });
    await executeDirectChatToolCall(mkToolCall('agent_search', { query: 'Google news' }), ctx);
    assert.equal(dispatcher.calls.length, 1);
    assert.deepEqual(guardrails.rows, []);
});

// ── T5: tier-tool-params memo ────────────────────────────────────────
test('T5 memo: one getConfig per shared getter; fixedParams flow through', async () => {
    configHolder.impl = async () => ({ fast: { my_tool: { p: 1 } } });
    const { ctx } = mkCtx();
    await executeDirectChatToolCall(mkToolCall('my_tool', {}), ctx);
    await executeDirectChatToolCall(mkToolCall('my_tool', {}, 'tc-2'), ctx);
    assert.deepStrictEqual(configHolder.calls, ['direct_chat_tier_tool_params']);
    assert.strictEqual(dispatcher.calls.length, 2);
    assert.deepStrictEqual(dispatcher.calls[0].opts.fixedParams, { p: 1 });
    assert.deepStrictEqual(dispatcher.calls[1].opts.fixedParams, { p: 1 });
});

test('T5b memo: rejected read warns per call, resets, then retries fresh', async () => {
    configHolder.impl = async () => { throw new Error('cfg down'); };
    const { ctx } = mkCtx();
    await executeDirectChatToolCall(mkToolCall('my_tool', {}), ctx);
    assert.strictEqual(dispatcher.calls.length, 1, 'dispatch still runs on config failure');
    assert.strictEqual(dispatcher.calls[0].opts.fixedParams, null);

    configHolder.impl = async () => ({ fast: { my_tool: { p: 2 } } });
    await executeDirectChatToolCall(mkToolCall('my_tool', {}, 'tc-2'), ctx);
    assert.deepStrictEqual(configHolder.calls, ['direct_chat_tier_tool_params', 'direct_chat_tier_tool_params']);
    assert.deepStrictEqual(dispatcher.calls[1].opts.fixedParams, { p: 2 });
});

// ── T6: D3 drift — per-variant tool-message encoding ────────────────
test('T6 string result: raw passthrough non-streamed, parsed+wrapped streamed', async () => {
    dispatcher.impl = async () => 'hello result';
    const a = await executeDirectChatToolCall(mkToolCall('my_tool'), mkCtx({ streamed: false }).ctx);
    assert.strictEqual(a.content, 'hello result');
    // The ENCODING still differs per variant. The tool's name no longer does:
    // it used to be absent here, and everything downstream that asks a result
    // what tool made it got undefined on this branch.
    assert.strictEqual(a._toolName, 'my_tool');
    assert.strictEqual(a._toolResult, 'hello result');

    const b = await executeDirectChatToolCall(mkToolCall('my_tool'), mkCtx({ streamed: true }).ctx);
    assert.strictEqual(b.content, JSON.stringify({ result: 'hello result' }));
    assert.strictEqual(b._toolName, 'my_tool');

    dispatcher.impl = async () => '{"a":1}';
    const c = await executeDirectChatToolCall(mkToolCall('my_tool'), mkCtx({ streamed: true }).ctx);
    assert.strictEqual(c.content, '{"a":1}');

    dispatcher.impl = async () => ({ ok: 1 });
    const d = await executeDirectChatToolCall(mkToolCall('my_tool'), mkCtx({ streamed: false }).ctx);
    const e = await executeDirectChatToolCall(mkToolCall('my_tool'), mkCtx({ streamed: true }).ctx);
    assert.strictEqual(d.content, JSON.stringify({ ok: 1 }));
    assert.strictEqual(e.content, JSON.stringify({ ok: 1 }));
});

test('T6b toolName fallback (D1): non-streamed falls back to toolCall.name, streamed does not', async () => {
    const bare = { id: 'tc-1', name: 'legacy_tool', function: {} };
    const { ctx, events } = mkCtx({ streamed: false });
    await executeDirectChatToolCall(bare, ctx);
    assert.strictEqual(events[0][1].name, 'legacy_tool');

    const { ctx: ctx2, events: events2 } = mkCtx({ streamed: true });
    await executeDirectChatToolCall(bare, ctx2);
    assert.strictEqual(events2[0][1].name, undefined);
});

// ── T7: SSE order, history, usage row ────────────────────────────────
test('T7 normal dispatch: events, history entry, usage row', async () => {
    dispatcher.impl = async () => ({ ok: 1 });
    const { ctx, events } = mkCtx();
    await executeDirectChatToolCall(mkToolCall('my_tool', { a: 1 }), ctx);

    assert.deepStrictEqual(events, [
        ['tool_start', { name: 'my_tool', args: { a: 1 } }],
        ['tool_end', { name: 'my_tool', result: { ok: 1 } }],
    ]);
    assert.deepStrictEqual(ctx.collectedToolHistory, [{
        name: 'my_tool',
        args: { a: 1 },
        status: 'done',
        resultPreview: JSON.stringify({ ok: 1 }),
    }]);
    assert.deepStrictEqual(usage.rows, [{
        user_id: 'user-1',
        agent_name: 'direct-chat',
        agent_type: 'chat',
        model: 'model-1',
        tool_name: 'my_tool',
        source: 'direct_chat',
        organization_id: 'org-1',
        conversation_id: 'conv-1',
    }]);
    // dispatch received the full option surface
    const opts = dispatcher.calls[0].opts;
    assert.strictEqual(opts.userId, 'user-1');
    assert.strictEqual(opts.userAuth.token, 'ua');
    assert.strictEqual(opts.orgId, 'org-n8n');
    assert.strictEqual(opts.timezone, 'Europe/Amsterdam');
});

test('T7b a step that answered with an error keeps that verdict on its history row, whatever the preview cut off', async () => {
    dispatcher.impl = async () => ({ error: `Say which file: this conversation has "${'a'.repeat(300)}" and "b.docx".` });
    const { ctx } = mkCtx();
    await executeDirectChatToolCall(mkToolCall('my_tool', { a: 1 }), ctx);
    const [entry] = ctx.collectedToolHistory;
    assert.strictEqual(entry.failed, true);
    assert.strictEqual(entry.resultPreview.length, 200);
});

// ── T8: session-skill activation ─────────────────────────────────────
test('T8 activation: dedup ids, rounds reset, SSE payload, model swap awaited', async () => {
    dispatcher.impl = async () => ({ activatedSkillIds: ['a', 'a', 'b'] });
    const { ctx, events, state } = mkCtx();
    await executeDirectChatToolCall(mkToolCall('activate_session_skill', {}), ctx);

    assert.deepStrictEqual(state.activated, ['a', 'b']);
    assert.strictEqual(state.rounds, 0);
    assert.strictEqual(state.swapCalls, 1);
    const skillEvt = events.find(([t]) => t === 'session_skills_updated');
    assert.deepStrictEqual(skillEvt[1], {
        skills: [{ id: 's1' }],
        activatedSkillIds: ['a', 'b'],
        completedSkillIds: [],
    });
});

test('T8b completion routes through handleSessionSkillCompleteResult', async () => {
    dispatcher.impl = async () => ({ done: true });
    const { ctx, state } = mkCtx();
    await executeDirectChatToolCall(mkToolCall('complete_session_skill', { skillId: 's1' }), ctx);
    assert.deepStrictEqual(state.completeCalls, [[{ skillId: 's1' }, { done: true }]]);
});

// ── T9: dispatch error path ──────────────────────────────────────────
test('T9 dispatch throw: no rethrow, error result in tool_end and message', async () => {
    dispatcher.impl = async () => { throw new Error('boom'); };
    const { ctx, events } = mkCtx();
    const out = await executeDirectChatToolCall(mkToolCall('my_tool'), ctx);
    assert.deepStrictEqual(events[1], ['tool_end', { name: 'my_tool', result: { error: 'boom' } }]);
    assert.strictEqual(out.content, JSON.stringify({ error: 'boom' }));
});

// ── T10: live modelId getter ─────────────────────────────────────────
test('T10 modelId is read live (swapModelForActiveStage contract)', async () => {
    const { ctx, state } = mkCtx();
    dispatcher.impl = async () => { state.model = 'model-2'; return { ok: 1 }; };
    await executeDirectChatToolCall(mkToolCall('my_tool'), ctx);
    assert.strictEqual(usage.rows[0].model, 'model-2');
});

// ── makeStreamCallback ───────────────────────────────────────────────
function mkStreamOpts(overrides = {}) {
    const rec = {
        sends: [],
        content: '',
        thinking: '',
        streamed: [],
        parts: [],
        toolCalls: [],
        lastId: null,
        usage: null,
        images: [],
        order: [],
    };
    const opts = {
        send: (t, d) => { rec.sends.push([t, d]); },
        streamContent: (t) => { rec.order.push('stream'); rec.streamed.push(t); },
        getThinkingPart: (partId) => {
            let part = rec.parts.find(p => p.id === partId);
            if (!part) { part = { id: partId, text: '', startedAt: 1, endedAt: null }; rec.parts.push(part); }
            return part;
        },
        maybeStreamNotebook: () => {},
        streamUntok: { restore: (t) => `R(${t})` },
        isMuted: () => false,
        appendContent: (t) => { rec.order.push('append'); rec.content += t; },
        appendThinking: (t) => { rec.thinking += t; },
        getThinkingParts: () => rec.parts,
        pushToolCall: (tc) => rec.toolCalls.push(tc),
        acceptToolCallEvents: false,
        onImage: null,
        onUsage: null,
        setLastResponseId: (id) => { rec.lastId = id; },
        responseIdLog: '[test] responseId:',
        ...overrides,
    };
    return { opts, rec };
}

test('T11 text: append before streamContent; mute drops both', () => {
    const { opts, rec } = mkStreamOpts();
    const cb = makeStreamCallback(opts);
    cb('text', { text: 'hi' });
    assert.strictEqual(rec.content, 'hi');
    assert.deepStrictEqual(rec.streamed, ['hi']);
    assert.deepStrictEqual(rec.order, ['append', 'stream']);

    const muted = mkStreamOpts({ isMuted: () => true });
    makeStreamCallback(muted.opts)('text', { text: 'nope' });
    assert.strictEqual(muted.rec.content, '');
    assert.deepStrictEqual(muted.rec.streamed, []);
});

test('T12 thinking: partId path + implicit auto-part + untokenised send', () => {
    const { opts, rec } = mkStreamOpts();
    const cb = makeStreamCallback(opts);
    cb('thinking', { text: 'aa', partId: 'p1' });
    assert.strictEqual(rec.parts[0].text, 'aa');
    assert.deepStrictEqual(rec.sends[0], ['thinking', { text: 'R(aa)', partId: 'p1' }]);

    // implicit block: no partId — appended to the live array with auto-N id
    const imp = mkStreamOpts();
    const cb2 = makeStreamCallback(imp.opts);
    cb2('thinking', { text: 'x' });
    cb2('thinking', { text: 'y' });
    assert.strictEqual(imp.rec.parts.length, 1);
    assert.strictEqual(imp.rec.parts[0].id, 'auto-0');
    assert.strictEqual(imp.rec.parts[0].text, 'xy');
    assert.strictEqual(imp.rec.thinking, 'xy');
});

test('T13 thinking_start/signature/stop mutate the part', () => {
    const { opts, rec } = mkStreamOpts();
    const cb = makeStreamCallback(opts);
    cb('thinking_start', { partId: 'p1', redacted: true });
    assert.strictEqual(rec.parts[0].redacted, true);
    assert.deepStrictEqual(rec.sends[0], ['thinking_start', { partId: 'p1', redacted: true }]);
    cb('thinking_signature', { partId: 'p1', signature: 'sig' });
    assert.strictEqual(rec.parts[0].signature, 'sig');
    assert.strictEqual(rec.sends.length, 1, 'signature never reaches SSE');
    cb('thinking_stop', { partId: 'p1' });
    assert.ok(rec.parts[0].endedAt);
    assert.deepStrictEqual(rec.sends[1], ['thinking_stop', { partId: 'p1', redacted: undefined }]);
});

test('T14 tool_use normalization + tool_call gating', () => {
    const { opts, rec } = mkStreamOpts();
    const cb = makeStreamCallback(opts);
    cb('tool_use', { id: 'id-1', name: 'x', input: { a: 1 }, thought_signature: 'ts' });
    assert.deepStrictEqual(rec.toolCalls[0], {
        id: 'id-1',
        type: 'function',
        function: { name: 'x', arguments: '{"a":1}' },
        _thought_signature: 'ts',
    });
    cb('tool_use', { name: 'y' });
    assert.match(rec.toolCalls[1].id, /^call_\d+_/);
    assert.strictEqual(rec.toolCalls[1].function.arguments, '{}');
    assert.strictEqual(rec.toolCalls[1]._thought_signature, undefined);

    // tool_call ignored on the primary stream, accepted on the follow-up
    cb('tool_call', { raw: 1 });
    assert.strictEqual(rec.toolCalls.length, 2);
    const follow = mkStreamOpts({ acceptToolCallEvents: true });
    makeStreamCallback(follow.opts)('tool_call', { raw: 1 });
    assert.deepStrictEqual(follow.rec.toolCalls, [{ raw: 1 }]);
});

test('T15 image + done gating (onImage/onUsage/responseId)', () => {
    const { opts, rec } = mkStreamOpts();
    const cb = makeStreamCallback(opts);
    cb('image', { data: 'zzz' });   // onImage null → dropped (follow-up behavior)
    assert.deepStrictEqual(rec.sends, []);

    const withImg = mkStreamOpts({ onImage: (d) => withImg.rec.images.push(d) });
    makeStreamCallback(withImg.opts)('image', { data: 'zzz', mimeType: 'image/png' });
    assert.deepStrictEqual(withImg.rec.images, [{ data: 'zzz', mimeType: 'image/png' }]);

    cb('done', { prompt_tokens: 5 });
    assert.strictEqual(rec.usage, null, 'onUsage null → usage not captured');
    assert.strictEqual(rec.lastId, null);

    const prim = mkStreamOpts({ onUsage: (d) => { prim.rec.usage = d; } });
    const cbp = makeStreamCallback(prim.opts);
    cbp('done', { prompt_tokens: 5, responseId: 'resp-1' });
    assert.deepStrictEqual(prim.rec.usage, { prompt_tokens: 5, responseId: 'resp-1' });
    assert.strictEqual(prim.rec.lastId, 'resp-1');

    cbp('error', { error: 'x' });
    assert.deepStrictEqual(prim.rec.sends.at(-1), ['error', { error: 'x' }]);
});

test('T16 live rebinding: retry-style array swaps are observed', () => {
    let parts = [];
    let calls = [];
    const { opts } = mkStreamOpts({
        getThinkingParts: () => parts,
        pushToolCall: (tc) => calls.push(tc),
    });
    const cb = makeStreamCallback(opts);
    cb('thinking', { text: 'a' });
    cb('tool_use', { id: 'i1', name: 'x' });
    assert.strictEqual(parts.length, 1);
    assert.strictEqual(calls.length, 1);

    // simulate the stream-retry reset: thinkingParts = []; streamToolCalls = [];
    parts = [];
    calls = [];
    cb('thinking', { text: 'b' });
    cb('tool_use', { id: 'i2', name: 'y' });
    assert.strictEqual(parts.length, 1);
    assert.strictEqual(parts[0].text, 'b');
    assert.deepStrictEqual(calls.map(c => c.id), ['i2']);
});

// ── compactToolResultForLLM pins ─────────────────────────────────────
test('compactToolResultForLLM: workspace_update + nbWriteFailed shapes', () => {
    assert.strictEqual(compactToolResultForLLM('s'), 's');
    assert.deepStrictEqual(
        compactToolResultForLLM({ _action: 'workspace_update', message: 'm', content: 'big' }),
        { action: 'notebook_updated', message: 'm' },
    );
    assert.deepStrictEqual(
        compactToolResultForLLM({ _nbWriteFailed: true, _revertContent: 'big', keep: 1 }),
        { keep: 1 },
    );
});

test('compactToolResultForLLM: office_edit\'s version card stays with the chat, the model reads the rest', () => {
    const card = { kind: 'presentation', url: '/api/storage/file/x', officeOf: { name: 'a.pptx', version: 2, packageHash: 'f'.repeat(64) } };
    assert.deepStrictEqual(compactToolResultForLLM({ file: card, version: 2, madeFrom: 'a.pptx v1', applied: [] }), { version: 2, madeFrom: 'a.pptx v1', applied: [] });
    assert.deepStrictEqual(compactToolResultForLLM({ file: { url: '/x' }, ok: 1 }), { file: { url: '/x' }, ok: 1 }, 'other tools\' files stay');
});

// ── Audio carries the tool that made it, on both branches ───────────
// The chat titles a clip from its source: a name containing 'tts' is speech,
// 'sfx' is a sound effect, anything else is music. A missing source therefore
// does not read as "unknown" on screen — it reads as "AI Generated Music",
// confidently and wrongly, which is why this is pinned per branch.
test('T7 a result knows its tool whether or not the round streamed', async () => {
    dispatcher.impl = async () => ({ audioUrl: 'https://example.test/a.mp3' });

    const plain = await executeDirectChatToolCall(mkToolCall('elevenlabs_tts'), mkCtx({ streamed: false }).ctx);
    assert.strictEqual(plain._toolName, 'elevenlabs_tts');

    const streamed = await executeDirectChatToolCall(mkToolCall('elevenlabs_tts'), mkCtx({ streamed: true }).ctx);
    assert.strictEqual(streamed._toolName, 'elevenlabs_tts');
});

// ── BFSF-354: the Privacy Shield tool block lists in direct chat ─────
// The agent tool loop honoured "Outside tools" / "Own server"; direct chat
// ignored both. Detection is injected into the real gate; synthetic data.
const toolPiiGate = require('../../../core/privacy/toolPiiGate');
const SYNTH_EMAIL = 'someone@example.test';
const OWN_SERVER_EMAIL = {
    enabled: true,
    privacyAction: 'redact',
    toolPiiPolicy: { external: { blockCategories: [] }, internal: { blockCategories: ['Email'] } },
};
const emailDetector = () => async (text, categories) => {
    const i = String(text).indexOf(SYNTH_EMAIL);
    if (i < 0 || !categories.includes('Email')) return { hasPii: false, entities: [] };
    return { hasPii: true, entities: [{ text: SYNTH_EMAIL, category: 'Email', label: 'Email Address', offset: i, length: SYNTH_EMAIL.length }] };
};

test('BFSF-354 an own-server block category in the arguments refuses the tool', async () => {
    toolPiiGate._deps.detectPii = emailDetector();
    const { ctx, events } = mkCtx({ orgShield: OWN_SERVER_EMAIL });
    const out = await executeDirectChatToolCall(mkToolCall('notebook_read', { note: `mail ${SYNTH_EMAIL}` }), ctx);

    assert.strictEqual(dispatcher.calls.length, 0, 'a refused tool must not be dispatched');
    assert.match(JSON.parse(out.content).error, /was not called: its arguments contained Email Address/);
    assert.deepStrictEqual(events[1], ['tool_end', { name: 'notebook_read', result: '[Tool blocked — arguments contain sensitive information (Email Address)]' }]);
    assert.strictEqual(guardrails.rows.length, 1);
    assert.strictEqual(guardrails.rows[0].action_taken, 'tool_blocked');
    assert.strictEqual(guardrails.rows[0].source, 'direct');
});

test('BFSF-354 a blocked category in an own-server result is stripped before the model reads it', async () => {
    toolPiiGate._deps.detectPii = emailDetector();
    dispatcher.impl = async () => ({ passage: `reach ${SYNTH_EMAIL}` });
    for (const streamed of [false, true]) {
        guardrails.rows = [];
        const { ctx, events } = mkCtx({ orgShield: OWN_SERVER_EMAIL, streamed });
        const out = await executeDirectChatToolCall(mkToolCall('kb_search', { query: 'contact' }), ctx);
        assert.ok(!out.content.includes(SYNTH_EMAIL), `streamed=${streamed}: the model still reads the blocked value`);
        assert.match(out.content, /\[blocked:email\]/);
        // The UI's tool_end carries the raw result, as in the agent loop.
        assert.deepStrictEqual(events[events.length - 1], ['tool_end', { name: 'kb_search', result: { passage: `reach ${SYNTH_EMAIL}` }, effect: 'reads' }]);
        assert.ok(guardrails.rows.some(r => r.action_taken === 'tool_result_redacted'));
    }
});

test('BFSF-354 an outside tool is not held to the own-server list', async () => {
    toolPiiGate._deps.detectPii = emailDetector();
    dispatcher.impl = async () => ({ sent: SYNTH_EMAIL });
    const { ctx } = mkCtx({ orgShield: OWN_SERVER_EMAIL });
    const out = await executeDirectChatToolCall(mkToolCall('gmail_send', { to: SYNTH_EMAIL }), ctx);
    assert.strictEqual(dispatcher.calls.length, 1);
    assert.ok(out.content.includes(SYNTH_EMAIL));
});

test('BFSF-354 a fail-closed org refuses the tool when the scan cannot run', async () => {
    toolPiiGate._deps.detectPii = async () => ({ hasPii: false, entities: [], degraded: true, degradedReason: 'guard_unreachable: test' });
    const { ctx } = mkCtx({ orgShield: { ...OWN_SERVER_EMAIL, privacyAction: 'block' } });
    const out = await executeDirectChatToolCall(mkToolCall('notebook_read', { note: 'x' }), ctx);
    assert.strictEqual(dispatcher.calls.length, 0);
    assert.match(JSON.parse(out.content).error, /PII guard is unavailable/);
});

test('a document tool that WROTE reloads the open editor; a read does not', async () => {
    documentTools.on = true;
    try {
        for (const [tool, reloads] of [['document_read', false], ['document_write', true], ['document_edit', true], ['create_document', true]]) {
            const { ctx, events } = mkCtx();
            await executeDirectChatToolCall(mkToolCall(tool, { documentId: 'd1' }), ctx);
            const updates = events.filter(([type]) => type === 'document_update');
            assert.strictEqual(updates.length, reloads ? 1 : 0, tool);
            if (reloads) assert.deepStrictEqual(updates[0][1], { documentId: 'd1', name: 'Plan', url: '/app/studio/documents/d1' });
        }
    } finally {
        documentTools.on = false;
    }
});

test('proposed page changes send document_suggestions (ids and a count), not a reload', async () => {
    documentTools.on = true;
    documentTools.result = { suggested: 3, batchId: 'b1', documentId: 'd1', name: 'Plan', url: '/app/studio/documents/d1', message: 'Proposed 3 changes' };
    try {
        const { ctx, events } = mkCtx();
        await executeDirectChatToolCall(mkToolCall('document_write', { documentId: 'd1' }), ctx);
        assert.deepStrictEqual(events.filter(([t]) => t === 'document_suggestions'), [['document_suggestions', { documentId: 'd1', batchId: 'b1', count: 3 }]]);
        assert.strictEqual(events.filter(([t]) => t === 'document_update').length, 0, 'nothing was written, so the editor is not reloaded');
        assert.ok('conversationId' in documentTools.lastCtx, 'the conversation id is handed to the tool');
        documentTools.result = { suggested: 0, documentId: 'd1', message: 'Nothing to propose' };
        const second = mkCtx();
        await executeDirectChatToolCall(mkToolCall('document_write', { documentId: 'd1' }), second.ctx);
        assert.strictEqual(second.events.filter(([t]) => t === 'document_suggestions').length, 0, 'no batch, no event');
    } finally {
        documentTools.on = false;
        documentTools.result = null;
    }
});

test('a sheet write hands its undo step to the open sheet with the reload, and neither the card nor the model gets it', async () => {
    documentTools.on = true;
    const changes = { A2: { before: 'Sem', after: 'Gerard' } };
    documentTools.result = { documentId: 'd1', name: 'Leden', replaced: 1, _sheetEdit: { tab: 't1', changes } };
    try {
        const { ctx, events } = mkCtx();
        const out = await executeDirectChatToolCall(mkToolCall('sheet_replace', { documentId: 'd1', confirm: true }), ctx);
        const updates = events.filter(([t]) => t === 'document_update');
        assert.deepStrictEqual(updates.map(([, d]) => d.sheet), [{ tab: 't1', changes }]);
        const end = events.find(([t]) => t === 'tool_end')[1];
        assert.strictEqual(end.result._sheetEdit, undefined);
        assert.doesNotMatch(out.content, /Gerard/);
        for (const [tool, result] of [['sheet_find', { documentId: 'd1', count: 3 }], ['sheet_query', { documentId: 'd1', rows: [] }], ['sheet_replace', { documentId: 'd1', dryRun: true, matched: 4 }]]) {
            documentTools.result = result;
            const read = mkCtx();
            await executeDirectChatToolCall(mkToolCall(tool, { documentId: 'd1' }), read.ctx);
            assert.strictEqual(read.events.filter(([t]) => t === 'document_update').length, 0, `${tool} changed nothing`);
        }
    } finally {
        documentTools.on = false;
        documentTools.result = null;
    }
});

test('a dashboard written into the hidden analysis copy of an upload opens it beside the chat; the model reads that it is open', async () => {
    documentTools.on = true;
    documentTools.hiddenCopies = new Set(['copy-1']);
    const message = 'Saved 6 cell(s) and 2 chart(s) (0 updated, 0 removed) in the new tab "Dashboard" of "Omzet-Q1".';
    try {
        documentTools.result = { documentId: 'copy-1', name: 'Omzet-Q1', saved: 6, createdTab: true, charts: 2, message };
        const { ctx, events } = mkCtx();
        const out = await executeDirectChatToolCall(mkToolCall('document_write', { documentId: 'copy-1', tab: 'Dashboard', createTab: true }), ctx);
        assert.deepStrictEqual(events.filter(([t]) => t === 'document_open'), [['document_open', { documentId: 'copy-1', name: 'Omzet-Q1', docType: 'spreadsheet' }]]);
        assert.match(JSON.parse(out.content).message, /now opens beside the chat/);
        documentTools.result = { documentId: 'own-1', name: 'Budget', saved: 6, createdTab: true, charts: 2, message };
        const other = mkCtx();
        const plain = await executeDirectChatToolCall(mkToolCall('document_write', { documentId: 'own-1' }), other.ctx);
        assert.strictEqual(other.events.filter(([t]) => t === 'document_open').length, 0, 'a document that is no hidden copy opens nothing');
        assert.doesNotMatch(JSON.parse(plain.content).message, /beside the chat|next to the user/);
    } finally {
        documentTools.on = false;
        documentTools.result = null;
        documentTools.hiddenCopies = new Set();
    }
});

test('the turn\'s document scope reaches the document tools through the call context', async () => {
    documentTools.on = true;
    try {
        const scope = { has: () => true, add() {} };
        const { ctx } = mkCtx({ documentScope: scope });
        await executeDirectChatToolCall(mkToolCall('document_read', { documentId: 'd1' }), ctx);
        assert.strictEqual(documentTools.lastCtx.documentScope, scope);
    } finally {
        documentTools.on = false;
    }
});

test('a workbook the chat built and kept in Documents joins the scope and its tool history entry names it', async () => {
    const id = 'aaaaaaaa-1111-4111-8111-111111111111';
    dispatcher.impl = async () => ({ success: true, downloadUrl: '/api/storage/proxy/x.xlsx', filename: 'Uren.xlsx', size: 9, documentId: id, documentUrl: `/app/studio/documents/${id}` });
    const { createDocumentScope } = require('../../../core/documents/aiDocumentScope');
    const scope = createDocumentScope();
    const { ctx } = mkCtx({ documentScope: scope });
    await executeDirectChatToolCall(mkToolCall('create_spreadsheet', { title: 'Uren' }), ctx);
    assert.ok(scope.createdInChat(id), 'in this turn');
    const [entry] = ctx.collectedToolHistory;
    assert.deepStrictEqual(entry.document, { id, name: 'Uren', kind: 'spreadsheet', tool: 'create_spreadsheet' });
    // The next turn of this conversation reads it back from the stored entry.
    const next = createDocumentScope({ history: [{ role: 'assistant', content: 'done', toolHistory: [JSON.parse(JSON.stringify(entry))] }] });
    assert.ok(next.has(id) && next.createdInChat(id));

    resetStubs();
    dispatcher.impl = async () => ({ success: true, downloadUrl: '/x.xlsx', filename: 'Uren.xlsx' });
    const notKept = mkCtx({ documentScope: createDocumentScope() }).ctx;
    await executeDirectChatToolCall(mkToolCall('create_spreadsheet', { title: 'Uren' }), notKept);
    assert.strictEqual(notKept.collectedToolHistory[0].document, undefined, 'a file not kept in Documents names no document');
});

test('Privacy Shield: template_fill_set_values gets the real values of this conversation\'s tokens, not the placeholders', async () => {
    documentTools.on = true;
    try {
        dlp.map = { '[person_1]': 'Jan Jansen' };
        // The real restore walks every string of the arguments (applyTokenMapToOutbound.untokeniseToolArgs).
        untok.impl = (args, map) => JSON.parse(JSON.stringify(args).split('[person_1]').join(map['[person_1]']));
        const { ctx } = mkCtx();
        await executeDirectChatToolCall(mkToolCall('template_fill_set_values', { values: { client_name: '[person_1]', items: [{ who: '[person_1]' }] } }), ctx);
        assert.deepStrictEqual(untok.calls[0].map, { '[person_1]': 'Jan Jansen' }, 'the conversation\'s own map');
        assert.deepStrictEqual(documentTools.lastArgs, { values: { client_name: 'Jan Jansen', items: [{ who: 'Jan Jansen' }] } });
        assert.strictEqual(documentTools.lastCtx.conversationId, 'conv-1', 'the tool knows its conversation, for the active fill');
    } finally {
        documentTools.on = false;
    }
});

test('a tool name that was not offered this turn is refused before dispatch and before the DLP restore', async () => {
    dlp.map = { '[email_1]': 'a@b.example' };
    const { ctx } = mkCtx({ getOfferedToolNames: () => new Set(['my_tool']) });
    const refused = await executeDirectChatToolCall(mkToolCall('kb_fetch', { ids: ['1'] }), ctx);
    assert.strictEqual(dispatcher.calls.length, 0, 'not dispatched');
    assert.strictEqual(untok.calls.length, 0, 'no real values restored');
    assert.match(JSON.parse(refused.content).error, /not available/);

    await executeDirectChatToolCall(mkToolCall('my_tool', { a: 1 }), ctx);
    assert.strictEqual(dispatcher.calls.length, 1, 'an offered name runs');
});

// ── Golden: one tool call, start to finish ──────────────────────────
// Each case runs once as the pre-check round and once as the streamed round.
// The record holds the message handed back, every event sent, what the call
// changed on the turn, the audit / usage / activity rows, what each tool
// kind was called with and the [DirectChat] log lines. Regenerate ONLY for
// an intended behaviour change:
//   UPDATE_GOLDEN=1 node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/toolExec.test.js

const GOLDEN = require('node:path').join(__dirname, 'toolExec.golden.json');
const TOKEN_MAP = { '[email_1]': SYNTH_EMAIL };
const piiHit = async () => ({ hasPii: true, entities: [{ label: 'Email Address' }, { label: 'Phone' }, { label: 'Email Address' }] });
const REGEX_ON = { enabled: true, rulesWithNames: [{ r: 1 }] };

/** @type {Array<{ name: string, call?: object, ctx?: object, setup?: () => void }>} */
const GOLDEN_CALLS = [
    { name: 'a tool that answers an object', call: mkToolCall('gmail_send', { to: 'a', body: 'b' }) },
    { name: 'a tool that answers nothing', call: mkToolCall('gmail_send', {}), setup: () => { dispatcher.impl = async () => undefined; } },
    { name: 'a tool that answers JSON as text', call: mkToolCall('kb_search', { query: 'x' }), setup: () => { dispatcher.impl = async () => '{"hits":2}'; } },
    { name: 'a tool that answers plain text', call: mkToolCall('kb_search', { query: 'x' }), setup: () => { dispatcher.impl = async () => 'two hits'; } },
    { name: 'a tool that answers a long text', call: mkToolCall('kb_search', { query: 'x' }), setup: () => { dispatcher.impl = async () => ({ text: 'x'.repeat(400) }); } },
    { name: 'a notebook update keeps only its message for the model', call: mkToolCall('update_notebook', {}), setup: () => { dispatcher.impl = async () => ({ _action: 'workspace_update', message: 'Updated.', content: 'the whole notebook' }); } },
    { name: 'a notebook update without a message is kept whole', call: mkToolCall('update_notebook', {}), setup: () => { dispatcher.impl = async () => ({ _action: 'workspace_update', content: 'the whole notebook' }); } },
    { name: 'a failed notebook write keeps the revert content from the model', call: mkToolCall('update_notebook', {}), setup: () => { dispatcher.impl = async () => ({ _nbWriteFailed: true, _revertContent: 'before', error: 'conflict' }); } },
    { name: 'arguments that are not JSON', call: { id: 'tc-2', function: { name: 'gmail_send', arguments: '{"to": "a"' } } },
    { name: 'no arguments at all', call: { id: 'tc-3', function: { name: 'gmail_send' } } },
    { name: 'the name only on the call itself', call: { id: 'tc-4', name: 'legacy_tool', function: { arguments: '{}' } } },
    { name: 'a name that was not offered', call: mkToolCall('kb_fetch', { ids: ['1'] }), ctx: { getOfferedToolNames: () => new Set(['my_tool']) }, setup: () => { dlp.map = TOKEN_MAP; } },
    { name: 'tokens are restored for a tool that writes', call: mkToolCall('gmail_send', { to: '[email_1]' }), setup: () => { dlp.map = TOKEN_MAP; } },
    ...['agent_search', 'web_search', 'search', 'brave_search', 'browse_web', 'read_url', 'Agent_Search'].map((tool) => (
        { name: `tokens restored in ${tool}`, call: mkToolCall(tool, { query: '[email_1]', url: 'https://example.test/[email_1]' }), setup: () => { dlp.map = TOKEN_MAP; } })),
    { name: 'an empty token map restores nothing', call: mkToolCall('gmail_send', { to: '[email_1]' }) },
    { name: 'a notebook write that was not asked for', call: mkToolCall('notebook_write', { content: 'x' }), ctx: { notebookWriteGate: { allowed: false, reason: 'The user did not ask for a notebook change.' } } },
    { name: 'a notebook write that was asked for', call: mkToolCall('notebook_insert', { content: 'x' }), ctx: { notebookWriteGate: { allowed: true } } },
    { name: 'another tool while notebook writes are off', call: mkToolCall('gmail_send', {}), ctx: { notebookWriteGate: { allowed: false, reason: 'no' } } },
    { name: 'the shield refuses the arguments', call: mkToolCall('notebook_read', { note: `mail ${SYNTH_EMAIL}` }), ctx: { orgShield: OWN_SERVER_EMAIL }, setup: () => { toolPiiGate._deps.detectPii = emailDetector(); } },
    { name: 'the shield strips the result for the model', call: mkToolCall('kb_search', { query: 'contact' }), ctx: { orgShield: OWN_SERVER_EMAIL }, setup: () => { toolPiiGate._deps.detectPii = emailDetector(); dispatcher.impl = async () => ({ passage: `reach ${SYNTH_EMAIL}` }); } },
    { name: 'the tier fixes parameters of the tool', call: mkToolCall('agent_search', { query: 'x' }), setup: () => { configHolder.impl = async () => ({ fast: { agent_search: { depth: 'basic' } }, pro: { agent_search: { depth: 'deep' } } }); } },
    { name: 'the tier has no parameters for this tool', call: mkToolCall('gmail_send', {}), setup: () => { configHolder.impl = async () => ({ pro: { agent_search: { depth: 'deep' } } }); } },
    { name: 'the tier parameters cannot be read', call: mkToolCall('gmail_send', {}), setup: () => { configHolder.impl = async () => { throw new Error('config down'); }; } },
    { name: 'a search the regex rules block', call: mkToolCall('agent_search', { query: 'BLOCKME now' }), ctx: { regexConfig: REGEX_ON, webSearchGuardPiiCategories: ['Email'] } },
    { name: 'a search the regex rules pass', call: mkToolCall('agent_search', { query: 'fine' }), ctx: { regexConfig: REGEX_ON } },
    { name: 'regex rules switched off', call: mkToolCall('agent_search', { query: 'BLOCKME now' }), ctx: { regexConfig: { enabled: false, rulesWithNames: [{ r: 1 }] } } },
    { name: 'a page read the regex rules block on its find text', call: mkToolCall('read_url', { url: 'https://example.test', find: 'BLOCKME' }), ctx: { regexConfig: REGEX_ON } },
    { name: 'a page read without an address is not guarded', call: mkToolCall('read_url', { url: 7 }), ctx: { regexConfig: REGEX_ON, webSearchGuardPiiCategories: ['Email'] }, setup: () => { pii.impl = piiHit; } },
    { name: 'another tool is not guarded as a search', call: mkToolCall('gmail_send', { query: 'BLOCKME' }), ctx: { regexConfig: REGEX_ON, webSearchGuardPiiCategories: ['Email'] }, setup: () => { pii.impl = piiHit; } },
    { name: 'a search with personal data, guard on', call: mkToolCall('agent_search', { query: 'who is x' }), ctx: { webSearchGuardPiiCategories: ['Email'], webSearchGuardEnabled: true }, setup: () => { pii.impl = piiHit; } },
    { name: 'a search with personal data, guard off', call: mkToolCall('agent_search', { query: 'who is x' }), ctx: { webSearchGuardPiiCategories: ['Email'] }, setup: () => { pii.impl = piiHit; } },
    { name: 'a search without personal data', call: mkToolCall('agent_search', { query: 'weather' }), ctx: { webSearchGuardPiiCategories: ['Email'], webSearchGuardEnabled: true } },
    { name: 'a search whose scan answers nothing', call: mkToolCall('agent_search', { query: 'weather' }), ctx: { webSearchGuardPiiCategories: ['Email'], webSearchGuardEnabled: true }, setup: () => { pii.impl = async () => null; } },
    { name: 'a search whose scan fails', call: mkToolCall('agent_search', { query: 'weather' }), ctx: { webSearchGuardPiiCategories: ['Email'], webSearchGuardEnabled: true }, setup: () => { pii.impl = async () => { throw new Error('guard down'); }; } },
    { name: 'a search with no categories to scan for', call: mkToolCall('agent_search', { query: 'who is x' }), ctx: { webSearchGuardPiiCategories: [], webSearchGuardEnabled: true }, setup: () => { pii.impl = piiHit; } },
    { name: 'loading tools', call: mkToolCall('load_tools', { names: ['gmail_send'] }) },
    { name: 'a webpage plan that is proposed', call: mkToolCall('propose_webpage_plan', { title: 'Site' }), setup: () => { kinds.plan = { _action: 'webpage_plan_proposed', planId: 'plan-1', plan: { title: 'Site' }, message: 'Proposed.' }; } },
    { name: 'a webpage plan that is refused', call: mkToolCall('propose_webpage_plan', {}), setup: () => { kinds.plan = { error: 'A plan needs a title.' }; } },
    { name: 'a document that is written', call: mkToolCall('document_write', { documentId: 'd1' }), ctx: { documentScope: 'the scope' }, setup: () => { documentTools.on = true; } },
    { name: 'a document that is read', call: mkToolCall('document_read', { documentId: 'd1' }), ctx: { userOrgId: null, convId: null }, setup: () => { documentTools.on = true; } },
    { name: 'a document with proposed changes', call: mkToolCall('document_edit', { documentId: 'd1' }), setup: () => { documentTools.on = true; documentTools.result = { suggested: 3, batchId: 'b1', documentId: 'd1', name: 'Plan', url: '/d1' }; } },
    { name: 'a document tool that fails', call: mkToolCall('document_write', { documentId: 'd1' }), setup: () => { documentTools.on = true; documentTools.result = { error: 'Not found', documentId: 'd1', suggested: 2, batchId: 'b2' }; } },
    { name: 'a document tool with nothing to propose', call: mkToolCall('document_write', { documentId: 'd1' }), setup: () => { documentTools.on = true; documentTools.result = { suggested: 0, batchId: 'b3', documentId: 'd1' }; } },
    { name: 'a webpage file that is written', call: mkToolCall('write_webpage', { file: 'index.html' }), ctx: { webpageBuilderReadSlots: { a: 1 } }, setup: () => { kinds.builder = { result: { ok: true }, webpageUpdate: { webpageId: 'w1', file: 'index.html', content: '<p>hi</p>', title: 'Home', extra: 'not sent' } }; } },
    { name: 'a webpage tool that changes nothing', call: mkToolCall('write_webpage', {}), setup: () => { kinds.builder = { result: { error: 'Read the file first.' } }; } },
    { name: 'a webpage database call without the page', call: mkToolCall('webpage_db_exec', { sql: 'select 1' }), setup: () => { kinds.db = { _action: 'webpage_db_update' }; } },
    { name: 'a webpage database write', call: mkToolCall('webpage_db_exec', { webpageId: 'w1', sql: 'insert' }), setup: () => { kinds.db = { _action: 'webpage_db_update', changes: 1 }; } },
    { name: 'a webpage database read', call: mkToolCall('webpage_db_exec', { webpageId: 'w1', sql: 'select 1' }), setup: () => { kinds.db = { rows: [] }; } },
    { name: 'a webpage database call that answers nothing', call: mkToolCall('webpage_db_exec', { webpageId: 'w1' }), setup: () => { kinds.db = 'nothing'; } },
    { name: 'a tool that throws', call: mkToolCall('gmail_send', {}), setup: () => { dispatcher.impl = async () => { throw new Error('mail server refused'); }; } },
    { name: 'a tool kind that throws', call: mkToolCall('load_tools', {}), ctx: { applyLoadTools: () => { throw new Error('unknown tool group'); } } },
    { name: 'a tool on this server', call: mkToolCall('ollama_chat', {}), setup: () => { kinds.integration = { isLocal: true, label: 'Ollama', integration: 'ollama' }; } },
    { name: 'a tool on this server without a label', call: mkToolCall('ollama_chat', {}), setup: () => { kinds.integration = { isLocal: true, integration: 'ollama' }; } },
    { name: 'a tool of an outside integration', call: mkToolCall('gmail_send', {}), setup: () => { kinds.integration = { isLocal: false, label: 'Gmail', integration: 'gmail' }; } },
    { name: 'a session skill is activated', call: mkToolCall('activate_session_skill', { skill_id: 's1' }), setup: () => { dispatcher.impl = async () => ({ activatedSkillIds: ['s1', 's2', 's1'] }); } },
    { name: 'a session skill activation that answers no ids', call: mkToolCall('activate_session_skill', { skill_id: 'zz' }), setup: () => { dispatcher.impl = async () => ({ error: 'Unknown skill.' }); } },
    { name: 'another tool that answers skill ids', call: mkToolCall('gmail_send', {}), setup: () => { dispatcher.impl = async () => ({ activatedSkillIds: ['s9'] }); } },
    { name: 'a session skill is completed', call: mkToolCall('complete_session_skill', { skill_id: 's1', summary: 'done' }), setup: () => { dispatcher.impl = async () => ({ success: true, completedSessionSkillIds: ['s1'] }); } },
    { name: 'the usage row cannot be written', call: mkToolCall('gmail_send', {}), setup: () => { kinds.usageThrows = true; } },
    { name: 'the activity row cannot be written', call: mkToolCall('gmail_send', {}), setup: () => { kinds.egressThrows = true; } },
    { name: 'no organisation, no conversation, no time zone', call: mkToolCall('gmail_send', {}), ctx: { userOrgId: null, convId: null, timezone: null, req: {}, getModelId: () => '' } },
    { name: 'no request on the turn', call: mkToolCall('gmail_send', {}), ctx: { req: null } },
];

test('golden: one tool call, start to finish, as the pre-check round and as the streamed round', async () => {
    const log = require('../../../telemetry/log');
    const lines = [];
    const real = { info: log.info, warn: log.warn, error: log.error };
    for (const level of ['info', 'warn', 'error']) log[level] = (...parts) => { if (String(parts[0]).startsWith('[DirectChat')) lines.push(`${level} ${parts.map(String).join(' ')}`); };
    // The activity row of each call: what logToolEgress is handed (it writes without being waited for).
    const integrationLogging = require('../../../core/integrations/integrationLogging');
    const realEgress = integrationLogging.logToolEgress;
    integrationLogging.logToolEgress = (o) => {
        if (kinds.egressThrows) throw new Error('activity log down');
        kinds.egress.push({ ...o, error: o.error ? String(o.error) : o.error, session: o.session ? 'the session' : o.session });
    };
    const actual = {};
    try {
        for (const item of GOLDEN_CALLS) {
            for (const streamed of [false, true]) {
                resetStubs();
                documentTools.on = false; documentTools.result = null; documentTools.lastCtx = null;
                toolPiiGate._deps.detectPii = async () => ({ hasPii: false, entities: [] });
                lines.length = 0;
                if (item.setup) item.setup();
                const { ctx, events, state } = mkCtx({ streamed, ...item.ctx });
                let out;
                try { out = await executeDirectChatToolCall(structuredClone(item.call), ctx); } catch (e) { out = { threw: String(e) }; }
                // The audit and activity rows are written without waiting.
                for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
                actual[`${item.name} (${streamed ? 'streamed' : 'pre-check'})`] = JSON.parse(JSON.stringify({
                    out, events, state, history: ctx.collectedToolHistory, guardrails: guardrails.rows, usage: usage.rows, egress: kinds.egress,
                    dispatched: dispatcher.calls, restored: untok.calls, kinds: kinds.calls, local: kinds.marked,
                    documentCtx: documentTools.lastCtx, configReads: configHolder.calls, logs: [...lines],
                }).replace(/"(durationMs|duration_ms|latency_ms)":\d+/g, '"$1":"<ms>"').replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<time>').replace(/x{100,}/g, (run) => `x×${run.length}`));
            }
        }
    } finally {
        Object.assign(log, real);
        integrationLogging.logToolEgress = realEgress;
        documentTools.on = false; documentTools.result = null;
    }
    if (process.env.UPDATE_GOLDEN) require('node:fs').writeFileSync(GOLDEN, `${JSON.stringify(actual, null, 1)}\n`);
    assert.deepStrictEqual(actual, JSON.parse(require('node:fs').readFileSync(GOLDEN, 'utf8')));
});
