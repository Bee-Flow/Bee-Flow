// @typecheck
/**
 * Characterisation of the payloads executeDirectChatToolCall builds: the full
 * option object handed to the dispatcher, the guardrail audit rows (regex,
 * PII block, PII monitor, tool block list), the usage row and the egress
 * log arguments. Pinned before the builders moved to toolExecPayloads.js.
 */

const test = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../../../testUtils/stubRequire');

const h = { dispatch: [], guard: [], usage: [], egress: [], pii: { hasPii: true, entities: [{ label: 'Email' }] } };

const restore = installResolveStub({
    '../../../core/privacy/guardrails': { checkRegexPatterns: (q) => (/BLOCKME/.test(q) ? [{ ruleName: 'r1' }, { ruleName: 'r2' }] : []) },
    '../../../core/tools/toolDisclosure': { LOAD_TOOLS_TOOL_NAME: 'load_tools' },
    '../../../core/tools/sessionSkillRuntime': { ACTIVATE_SESSION_SKILL_TOOL_NAME: 'a', COMPLETE_SESSION_SKILL_TOOL_NAME: 'c' },
    '../../../core/tools/toolDispatcher': { executeTool: async (name, args, opts) => { h.dispatch.push({ name, args, opts }); return { ok: 1 }; } },
    '../../../core/http/outboundProbe': { runWithProbe: async (fn) => ({ result: await fn(), probe: { probed: true } }), markLocal: () => {} },
    '../../../core/integrations/integrationToolMap': { resolveIntegration: () => null },
    '../../../integrations/webpageBuilderTools': { isBuilderTool: () => false, executeBuilderTool: async () => ({ result: {} }) },
    '../../../integrations/documentBuilderTools': { isDocumentTool: () => false, executeDocumentTool: async () => ({}) },
    '../../../integrations/webpageDbTools': { isDbTool: () => false, executeDbTool: async () => ({}) },
    '../../../integrations/webpagePlanTool': { executeProposeWebpagePlan: () => ({}) },
    '../../../core/dlp/applyTokenMapToOutbound': { untokeniseToolArgs: (a) => a },
    '../../../stores/guardrailEventStore': { logGuardrailEvent: (row) => { h.guard.push(row); return Promise.resolve(); } },
    '../../../stores/configStore': { getConfig: async () => null },
    '../../../core/dlp/dlpRunner': { getConversationTokenMap: () => ({}) },
    '../../../core/privacy/piiDetection': { detectPii: async () => h.pii, restoreTokens: (t) => t },
    '../../../stores/usageStore': { logUsage: async (row) => { h.usage.push(row); } },
    '../../../core/integrations/integrationLogging': { logToolEgress: (a) => h.egress.push(a) },
    '../../stores/configStore': { getConfig: async () => null, setConfig: async () => true, getAllConfig: async () => ({}) },
});
test.after(() => restore());
test.beforeEach(() => { h.dispatch = []; h.guard = []; h.usage = []; h.egress = []; });

const { executeDirectChatToolCall } = require('./toolExec');

function mkCtx(over = {}) {
    const events = [];
    const ctx = {
        streamed: true, userAuth: { token: 'ua' }, convId: 'conv-1', resolvedTier: 'fast', userOrgId: 'org-1', userId: 'user-1',
        n8nOrgId: 'org-n8n', req: { session: { user: { id: 'user-1' } } }, regexConfig: null, webSearchGuardPiiCategories: null,
        webSearchGuardEnabled: false, incognito: true, nanoBananaSettings: { nb: 1 }, attachments: [{ a: 1 }],
        sessionSkills: [{ id: 's1' }], webpageBuilderReadSlots: { s: 1 }, collectedToolHistory: [],
        getModelId: () => 'model-1', getActivatedSessionSkillIds: () => ['x'], getCompletedSessionSkillIds: () => ['y'],
        getRoundsInCurrentStep: () => 4, onImageGenerated: () => {}, onSkillsActivated: () => {},
        send: (t, d) => events.push([t, d]), getTierToolParams: async () => ({ fast: { my_tool: { fixed: true } } }),
        ...over,
    };
    return { ctx, events };
}
const call = (name, args) => ({ id: 'tc-1', function: { name, arguments: JSON.stringify(args) } });

test('dispatcher options: the full surface, timezone default, tier overrides', async () => {
    const { ctx } = mkCtx();
    await executeDirectChatToolCall(call('my_tool', { a: 1 }), ctx);
    const { opts } = h.dispatch[0];
    assert.deepStrictEqual(Object.keys(opts), [
        'userId', 'session', 'userAuth', 'fixedParams', 'agentId', 'conversationId', 'orgId', 'send', 'incognito',
        'nanoBananaSettings', 'req', 'attachments', 'sessionSkills', 'activatedSessionSkillIds', 'completedSessionSkillIds',
        'roundsInCurrentStep', 'timezone', 'onImageGenerated', 'onWebResults', 'a2ui', 'onSkillsActivated', 'chatFiles', 'conversationRows', 'onViewImage', 'orgShield',
    ]);
    const { send, onImageGenerated, onSkillsActivated, ...plain } = opts;
    assert.deepStrictEqual(plain, {
        userId: 'user-1', session: ctx.req.session, userAuth: { token: 'ua' }, fixedParams: { fixed: true }, agentId: null,
        conversationId: 'conv-1', orgId: 'org-n8n', incognito: true, nanoBananaSettings: { nb: 1 }, req: ctx.req,
        attachments: [{ a: 1 }], sessionSkills: [{ id: 's1' }], activatedSessionSkillIds: ['x'], completedSessionSkillIds: ['y'],
        roundsInCurrentStep: 4, timezone: 'Europe/Amsterdam',
        // A web search's results card has no receiver in this context.
        onWebResults: undefined,
        // show_ui's surfaces (none in this context: the client did not ask for A2UI).
        a2ui: undefined,
        // read_file / view_image read the conversation's files from here (none in this context).
        chatFiles: [], onViewImage: null,
        // list_images reads the conversation as the turn holds it (none in this context).
        conversationRows: undefined,
        // view_file_pages covers what the turn's shield would replace (none resolved in this context).
        orgShield: undefined,
    });
    assert.strictEqual(send, ctx.send);
    assert.strictEqual(onImageGenerated, ctx.onImageGenerated);
    assert.strictEqual(onSkillsActivated, ctx.onSkillsActivated);
});

test('usage row + egress payload', async () => {
    const { ctx } = mkCtx();
    await executeDirectChatToolCall(call('my_tool', { a: 1 }), ctx);
    assert.deepStrictEqual(h.usage, [{
        user_id: 'user-1', agent_name: 'direct-chat', agent_type: 'chat', model: 'model-1', tool_name: 'my_tool',
        source: 'direct_chat', organization_id: 'org-1', conversation_id: 'conv-1',
    }]);
    const { durationMs, ...egress } = h.egress[0];
    assert.strictEqual(typeof durationMs, 'number');
    assert.deepStrictEqual(egress, {
        toolName: 'my_tool', toolArgs: { a: 1 }, result: { ok: 1 }, error: null, probe: { probed: true }, source: 'direct_chat',
        model: 'model-1', session: ctx.req.session, ids: { organization_id: 'org-1', user_id: 'user-1', conversation_id: 'conv-1' },
    });
});

test('guardrail rows: regex, PII block, PII monitor; read_url guard text', async () => {
    const base = { organization_id: 'org-1', user_id: 'user-1', conversation_id: 'conv-1', direction: 'input', source: 'direct', model: 'model-1' };
    const { ctx } = mkCtx({ regexConfig: { enabled: true, rulesWithNames: [] } });
    await executeDirectChatToolCall(call('agent_search', { query: 'BLOCKME' }), ctx);
    await executeDirectChatToolCall(call('read_url', { url: 'http://x', find: 'BLOCKME' }), ctx);
    const row = { ...base, violation_type: 'regex', violation_categories: 'r1, r2', action_taken: 'search_blocked' };
    assert.deepStrictEqual(h.guard, [row, row]);
    h.guard = [];
    // The further queries of a call leave Bee Flow the same way as the first: the guard reads them all.
    await executeDirectChatToolCall(call('agent_search', { query: 'fine', queries: ['also fine', 'BLOCKME'] }), ctx);
    await executeDirectChatToolCall(call('agent_search', { queries: ['BLOCKME'] }), ctx);
    assert.deepStrictEqual(h.guard, [row, row]);
    assert.equal(h.dispatch.length, 0, 'a refused search is never dispatched');
    h.guard = [];
    const pii = mkCtx({ webSearchGuardPiiCategories: ['Email'], webSearchGuardEnabled: true });
    await executeDirectChatToolCall(call('agent_search', { query: 'q' }), pii.ctx);
    const mon = mkCtx({ webSearchGuardPiiCategories: ['Email'] });
    await executeDirectChatToolCall(call('agent_search', { query: 'q' }), mon.ctx);
    assert.deepStrictEqual(h.guard, [
        { ...base, violation_type: 'pii', violation_categories: 'Email', action_taken: 'search_blocked' },
        { ...base, violation_type: 'pii', violation_categories: 'Email', action_taken: 'pii_detected' },
    ]);
});

test('turning scans off for web search bypasses legacy PII checks and preserves metadata logging', async () => {
    const orgShield = { enabled: true, toolPiiPolicy: { external: {
        blockCategories: ['Email'],
        appPolicies: { 'agent-search': { scanEnabled: false, blockCategories: ['Email'] } },
    } } };
    const { ctx } = mkCtx({ orgShield, webSearchGuardEnabled: true, webSearchGuardPiiCategories: ['Email'] });
    await executeDirectChatToolCall(call('agent_search', { query: 'example@example.test' }), ctx);
    assert.strictEqual(h.dispatch.length, 1);
    assert.deepStrictEqual(h.guard, []);
    assert.strictEqual(h.egress[0].skipPiiScan, true);
});

test('the first browse_web call of a turn is not dispatched and leaves no step; the ask of a later round runs', async () => {
    const { newBrowseAsk, roundEnded, BROWSER_NOT_STARTED_NOTE } = require('./browseAskTwice.mts');
    const browseAsk = newBrowseAsk();
    const { ctx, events } = mkCtx({ browseAsk, userMessage: () => 'What does it cost?' });
    const held = await executeDirectChatToolCall(call('browse_web', { task: 'find the price' }), ctx);
    assert.deepStrictEqual(JSON.parse(held.content), { started: false, note: BROWSER_NOT_STARTED_NOTE });
    assert.equal(h.dispatch.length, 0);
    assert.deepStrictEqual(events, [['tool_pending_clear', { name: 'browse_web' }]]);
    assert.deepStrictEqual(ctx.collectedToolHistory, []);
    assert.deepStrictEqual(h.usage, []);

    roundEnded(browseAsk, [held]);
    await executeDirectChatToolCall(call('browse_web', { task: 'find the price' }), ctx);
    assert.deepStrictEqual(h.dispatch.map((d) => d.name), ['browse_web']);
});
