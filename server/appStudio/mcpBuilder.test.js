/**
 * App Studio over MCP — the tool surface and the call envelope.
 *
 * What is worth pinning here is not that the builder tools work (builderTools's
 * own suites cover that) but the three things this layer alone is responsible
 * for: the gate is really a gate, the shared TOOL_SCHEMAS constant is not
 * mutated while appId is spliced in, and a call cannot reach a builder tool
 * without an app to act on.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

// The MCP calls here use store fixtures, so no Redis subscriber is needed.
delete process.env.REDIS_URL;

const mcpBuilder = require('./mcpBuilder');
const { TOOL_SCHEMAS, MUTATING_TOOLS } = require('./builderTools');

function withEnv(value, fn) {
    const prev = process.env.STUDIO_MCP_ENABLED;
    if (value === undefined) delete process.env.STUDIO_MCP_ENABLED;
    else process.env.STUDIO_MCP_ENABLED = value;
    try { return fn(); } finally {
        if (prev === undefined) delete process.env.STUDIO_MCP_ENABLED;
        else process.env.STUDIO_MCP_ENABLED = prev;
    }
}

test('the endpoint is off unless the flag is exactly "1"', () => {
    withEnv(undefined, () => assert.equal(mcpBuilder.isEnabled(), false));
    withEnv('', () => assert.equal(mcpBuilder.isEnabled(), false));
    withEnv('0', () => assert.equal(mcpBuilder.isEnabled(), false));
    // Deliberately strict: a surface that authors application logic from a
    // static token should not switch itself on for "true"/"yes"/"on".
    withEnv('true', () => assert.equal(mcpBuilder.isEnabled(), false));
    withEnv('yes', () => assert.equal(mcpBuilder.isEnabled(), false));
    withEnv('1', () => assert.equal(mcpBuilder.isEnabled(), true));
});

test('splicing appId into the schemas never mutates the shared constant', () => {
    // TOOL_SCHEMAS is sent on every in-product builder turn and its byte
    // stability is what keeps the prompt cache warm (schemas.js says so). If
    // this layer mutated it, enabling MCP would silently change the cache key
    // of every builder turn on the instance.
    const before = JSON.stringify(TOOL_SCHEMAS);
    mcpBuilder.buildToolList();
    mcpBuilder.buildToolList();
    assert.equal(JSON.stringify(TOOL_SCHEMAS), before);
});

test('every app_* tool requires an appId; the entry points do not', () => {
    const tools = mcpBuilder.buildToolList();
    assert.ok(tools.length > 25, 'the whole builder surface should be advertised');

    for (const tool of tools) {
        const required = tool.inputSchema.required || [];
        if (mcpBuilder.APPLESS_TOOLS.has(tool.name)) {
            assert.ok(!required.includes('appId'), `${tool.name} should not demand an appId`);
            assert.ok(!tool.inputSchema.properties.appId, `${tool.name} should not offer an appId`);
        } else {
            assert.ok(required.includes('appId'), `${tool.name} must require an appId`);
            assert.equal(tool.inputSchema.properties.appId.type, 'string');
        }
    }
});

test('a tool schema keeps its own required fields when appId is added', () => {
    // app_add_components has real required args; the envelope must not replace
    // them, only prepend to them.
    const add = mcpBuilder.buildToolList().find((t) => t.name === 'app_add_components');
    const source = TOOL_SCHEMAS.find((t) => t.function.name === 'app_add_components').function;
    for (const key of (source.parameters.required || [])) {
        assert.ok(add.inputSchema.required.includes(key), `lost required arg ${key}`);
    }
    for (const key of Object.keys(source.parameters.properties || {})) {
        assert.ok(add.inputSchema.properties[key], `lost property ${key}`);
    }
});

test('route-only tools are not advertised', () => {
    const names = new Set(mcpBuilder.buildToolList().map((t) => t.name));
    // app_propose_plan is finished by the SSE route and app_mark_phase drives a
    // progress bar; neither half exists here.
    assert.ok(!names.has('app_propose_plan'));
    assert.ok(!names.has('app_mark_phase'));
    assert.ok(names.has('app_add_components'), 'the real work must still be there');
    assert.ok(names.has('studio_get_guide'));
    assert.ok(names.has('studio_list_apps'));
    assert.ok(names.has('studio_create_app'));
});

test('write tools are advertised as writes', () => {
    const tools = new Map(mcpBuilder.buildToolList().map((t) => [t.name, t]));
    for (const name of MUTATING_TOOLS) {
        if (!tools.has(name)) continue;
        assert.equal(tools.get(name).annotations.readOnlyHint, false, `${name} must not claim to be read-only`);
    }
    assert.equal(tools.get('app_get_draft').annotations.readOnlyHint, true);
    assert.equal(tools.get('app_dry_run').annotations.readOnlyHint, true);
    assert.equal(tools.get('studio_list_apps').annotations.readOnlyHint, true);
    assert.equal(tools.get('app_remove_screen').annotations.destructiveHint, true);
});

test('an unknown tool is refused without touching the store', async () => {
    const { result } = await mcpBuilder.callTool('app_definitely_not_a_tool', {}, { userId: 'u1' });
    assert.match(result.error, /Unknown tool/);
});

test('an app_* call without an appId is refused before any load', async () => {
    // No DB is configured in this suite, so reaching the store at all would
    // throw — the assertion is really "the guard runs first".
    const { result } = await mcpBuilder.callTool('app_add_screen', { name: 'Home' }, { userId: 'u1' });
    assert.match(result.error, /needs an appId/);
    const blank = await mcpBuilder.callTool('app_add_screen', { appId: '   ' }, { userId: 'u1' });
    assert.match(blank.result.error, /needs an appId/);
});

test('the guide is the same one the in-product builder gets', async () => {
    const { result } = await mcpBuilder.callTool('studio_get_guide', {}, { userId: 'u1' });
    assert.ok(typeof result.guide === 'string');
    // It must carry the component catalog — that is the whole reason the tool
    // exists, since the tool descriptions teach the protocol and not the
    // vocabulary.
    assert.ok(result.guide.length > 20000, 'the guide should include the rendered catalog');
    assert.match(result.guide, /app_add_components/);
    // This channel has no per-turn user message, so the guide must send the
    // agent to the list tools — never to an OWNER CONTEXT note it will not get.
    assert.ok(!result.guide.includes('listed in the OWNER CONTEXT note'), 'the guide never points at the note');
    assert.match(result.guide, /call `app_list_automations` for the owner's automations/);
});

test('the guide opens with what differs over MCP: no injected draft state, no plan tools, its own screenshot budget', async () => {
    const { result } = await mcpBuilder.callTool('studio_get_guide', {}, { userId: 'u1' });
    const { MCP_GUIDE_PREAMBLE } = require('./mcpGuide/preamble.mts');
    assert.ok(result.guide.startsWith('## Reading this guide over MCP\n') && result.guide.startsWith(MCP_GUIDE_PREAMBLE));
    // The claims of the in-product prompt that do not hold here are each answered.
    const inProduct = require('./builderPrompt').buildSystemPrompt({ toolset: 'full' });
    assert.match(inProduct, /is injected into the conversation each turn/);
    assert.match(MCP_GUIDE_PREAMBLE, /NO DRAFT STATE IS SENT TO YOU.*call app_get_draft/);
    assert.match(inProduct, /bundle app_set_plan\(\{todos\}\)/);
    assert.match(MCP_GUIDE_PREAMBLE, /app_set_plan is accepted and does nothing/);
    assert.match(MCP_GUIDE_PREAMBLE, /app_propose_plan and app_mark_phase do not exist here/);
    const { SHOT_MAX_PER_WINDOW } = mcpBuilder._test;
    assert.ok(MCP_GUIDE_PREAMBLE.includes(`the budget is ${SHOT_MAX_PER_WINDOW} per 10 minutes`));
    // It names only tools this surface serves.
    const served = new Set(mcpBuilder.TOOL_NAMES);
    for (const tool of MCP_GUIDE_PREAMBLE.match(/\bapp_[a-z_]+/g)) {
        assert.ok(served.has(tool) || ['app_propose_plan', 'app_mark_phase'].includes(tool), `${tool} is served over MCP`);
    }
    // The in-product prompt does not carry it.
    assert.ok(!inProduct.includes('Reading this guide over MCP'));
});

test('the guide appends the MCP-only sections; the in-product prompt does not carry them', async () => {
    const { buildSystemPrompt } = require('./builderPrompt');
    const { result } = await mcpBuilder.callTool('studio_get_guide', {}, { userId: 'u1' });
    const inProduct = buildSystemPrompt({ toolset: 'full' });
    assert.match(result.guide, /## Testing actions \(MCP\)/);
    assert.ok(result.guide.includes(`\n\n${inProduct}\n\n## Testing actions (MCP)`), 'the builder prompt is in it, unchanged, before the MCP sections');
    assert.equal(inProduct.includes('Testing actions'), false);
    assert.equal(buildSystemPrompt().includes('Testing actions'), false);
    assert.match(result.guide, /app_save_test/);
    assert.match(result.guide, /app_run_tests/);
    assert.match(result.guide, /app_upsert_test/);
    assert.match(result.guide, /app_repair_test_data/);
    assert.match(result.guide, /read_records_page/);
    assert.match(result.guide, /prepareFiles/);
    assert.match(result.guide, /app_list_tests/);
    assert.match(result.guide, /app_delete_test \{ testId, expectRevision \}/);
    assert.match(result.guide, /app_get_test_run \{ roundId, testId\? \}/);
    assert.match(result.guide, /Never delete a failing test/);
});

test('the saved-test tools are advertised as writes with appId required', () => {
    const tools = new Map(mcpBuilder.buildToolList().map((t) => [t.name, t]));
    for (const name of ['app_save_test', 'app_run_tests', 'app_repair_test_data']) {
        const tool = tools.get(name);
        assert.ok(tool, `${name} is listed`);
        assert.equal(tool.annotations.readOnlyHint, false, `${name} is a write`);
        assert.ok(tool.inputSchema.required.includes('appId'));
    }
    assert.deepEqual(tools.get('app_save_test').inputSchema.required, ['appId', 'actionId', 'name']);
    const repair = tools.get('app_repair_test_data').inputSchema;
    assert.deepEqual(repair.required, ['appId', 'testId', 'expectRevision', 'given']);
    assert.equal(repair.additionalProperties, false);
    assert.equal(repair.properties.dryRun.default, true);
});

test('app_save_test and app_run_tests never reach the draft loader without an appId', async () => {
    const { result } = await mcpBuilder.callTool('app_run_tests', {}, { userId: 'u1' });
    assert.match(result.error, /needs an appId/);
});

test('the screenshot budget is per user and refills', () => {
    const { takeScreenshotBudget, SHOT_MAX_PER_WINDOW, _shotBudget } = mcpBuilder._test;
    _shotBudget.clear();
    for (let i = 0; i < SHOT_MAX_PER_WINDOW; i++) {
        assert.equal(takeScreenshotBudget('shot-user'), true, `call ${i + 1} should be allowed`);
    }
    // Reloading the draft per call resets the tool's own per-turn counter, so
    // without this a stateless endpoint would have no screenshot ceiling at all.
    assert.equal(takeScreenshotBudget('shot-user'), false);
    assert.equal(takeScreenshotBudget('other-user'), true, 'budgets do not leak between users');

    _shotBudget.set('shot-user', { count: SHOT_MAX_PER_WINDOW, resetAt: Date.now() - 1 });
    assert.equal(takeScreenshotBudget('shot-user'), true, 'an expired window refills');
    _shotBudget.clear();
});

test('app_code_render draws in the same browser as app_screenshot and spends the same budget', async () => {
    const { SHOT_MAX_PER_WINDOW, _shotBudget } = mcpBuilder._test;
    _shotBudget.set('render-user', { count: SHOT_MAX_PER_WINDOW, resetAt: Date.now() + 60_000 });
    const { result } = await mcpBuilder.callTool('app_code_render', { appId: 'app_x', component: 'Card' }, { userId: 'render-user' });
    assert.match(result.content, /budget spent/);
    _shotBudget.clear();
});

test('row counts are keyed by table id whichever key the store used', () => {
    const model = { tables: [{ id: 'tbl_a', key: 'alpha' }, { id: 'tbl_b', key: 'beta' }] };
    assert.deepEqual(mcpBuilder.normalizeRowCounts(model, { tbl_a: 3, beta: '7' }), { tbl_a: 3, tbl_b: 7 });
    assert.deepEqual(mcpBuilder.normalizeRowCounts(model, null), {});
    assert.deepEqual(mcpBuilder.normalizeRowCounts(null, { tbl_a: 3 }), {});
});

test('app_set_plan over MCP succeeds as a no-op instead of failing', async () => {
    const { result } = await mcpBuilder.callTool('app_set_plan', { appId: 'app_x', todos: [{ text: 'a' }] }, { userId: 'u1' });
    assert.equal(result.ok, true);
    assert.equal(result.error, undefined);
    const tool = mcpBuilder.buildToolList().find((t) => t.name === 'app_set_plan');
    assert.match(tool.description, /no-op/);
});

/** Replace module members for one test; `restore()` puts them back. */
function stubber() {
    const restore = [];
    const stub = (mod, key, value) => { restore.push([mod, key, mod[key]]); mod[key] = value; };
    return { stub, restore: () => { for (const [mod, key, prev] of restore.reverse()) mod[key] = prev; } };
}

/** The stores of one app the token's user may edit, with `definition` and the data `model`. */
function stubApp(stub, { definition = {}, model = null } = {}) {
    const appStore = require('../stores/studioAppStore');
    const dataStore = require('../stores/studioAppDataStore');
    const linked = require('./linkedTables');
    const saves = [];
    const seen = [];
    stub(appStore, 'getStudioApp', async () => ({ id: 'app_1', name: 'A', definition, definitionVersion: 1, organizationId: null }));
    stub(appStore, 'canWriteStudioApp', () => true);
    stub(appStore, 'saveDefinition', async (...a) => { saves.push(a); return { ok: true, version: 2 }; });
    stub(dataStore, 'getDataModel', async () => ({ model, modelVersion: 3, rowCounts: { tbl_l1: 0 } }));
    stub(dataStore, 'listDatasets', async () => []);
    stub(linked, 'attachLinkedTables', async (wrap, owner) => {
        seen.push(owner);
        if (!model) return;
        wrap.linkedTables = new Map([['tbl_l1', { rowCount: 57, mode: 'read' }]]);
        wrap.rowCounts = { tbl_l1: 57 };
    });
    return { saves, seen };
}

test('the MCP draft loads linked tables and shows their live row counts', async () => {
    const model = { tables: [{ id: 'tbl_l1', key: 'invoices', fields: [] }] };
    const { stub, restore } = stubber();
    try {
        const { seen } = stubApp(stub, { model });
        const { draftWrap, error } = await mcpBuilder.loadDraft('app_1', 'u_1');
        assert.ok(!error, error);
        assert.deepEqual(seen, ['u_1'], 'the owner is passed through');
        assert.equal(draftWrap.rowCounts.tbl_l1, 57);
        assert.ok(draftWrap.linkedTables instanceof Map);
    } finally {
        restore();
    }
});

test('over MCP a table migration preview keeps the draft version and a real edit saves', async (t) => {
    const { stub, restore } = stubber();
    t.after(restore);
    const { saves } = stubApp(stub);
    t.mock.method(require('../stores/userStore'), 'getUser', async () => null);
    const dataStore = require('../stores/studioAppDataStore');
    const report = { summary: 'Create notes', recomputed: [], converted: [], unsupported: [] };
    const preview = t.mock.method(dataStore, 'previewDataModelChange', async () => ({ ok: true, currentVersion: 3, report }));
    const saveModel = t.mock.method(dataStore, 'saveDataModel', async () => ({ ok: true, version: 4 }));
    t.mock.method(dataStore, 'getRowCounts', async () => ({}));
    const args = { appId: 'app_1', key: 'notes', fields: [{ key: 'body', type: 'text' }] };
    const call = (overrides) => mcpBuilder.callTool('app_upsert_table', { ...args, ...overrides }, { userId: 'u_1' });

    const rejected = await call({ dryRun: true, fields: [] });
    assert.match(rejected.result.error, /fields/);
    assert.equal(preview.mock.callCount(), 0);

    const { result } = await call({ dryRun: true });
    assert.equal(result.dryRun, true);
    assert.equal(result.saved, false);
    assert.equal(result.migration, report.summary);
    assert.equal(result.modelVersion, 3);
    assert.equal(result.version, 1);
    assert.equal(preview.mock.callCount(), 1);
    assert.equal(saveModel.mock.callCount(), 0);
    assert.equal(saves.length, 0);

    const written = await call({ dryRun: false });
    assert.equal(written.result.error, undefined);
    assert.equal(written.result.version, 2);
    assert.equal(written.result.modelVersion, 4);
    assert.equal(saveModel.mock.callCount(), 1);
    assert.equal(saves.length, 1);
});

test('over MCP a call that lets a code event send data out is refused and not saved', async () => {
    const { timelineApp } = require('./code/code.testkit.mts');
    const actions = {
        act_local: { kind: 'sequence', steps: [{ kind: 'toast', message: 'ok' }] },
        act_mail: { kind: 'sequence', steps: [{ kind: 'send_email', to: 'desk@example.test', subject: 'x', body: 'y' }] },
    };
    const definition = timelineApp([{ id: 'cmp_a0000001', events: { approve: 'act_local' } }], { actions });
    const { stub, restore } = stubber();
    try {
        const { saves } = stubApp(stub, { definition });
        const args = { appId: 'app_1', updates: [{ id: 'cmp_a0000001', props: { events: { approve: 'act_mail' } } }] };
        const { result } = await mcpBuilder.callTool('app_update_component', args, { userId: 'u_1' });
        assert.match(result.error, /A person confirms this in the App Studio editor/);
        assert.match(result.error, /send_email/);
        assert.equal(saves.length, 0, 'nothing is saved');
    } finally {
        restore();
    }
});

test('the builder and MCP save and read all version 7 run and source options without changing older definitions', async () => {
    const { emptyDefinition } = require('./componentSpecs');
    const { canonicalizeAppDefinition } = require('./canonicalize');
    const { requiredSchemaVersion } = require('./schemaSince.mts');
    const { applyToolCall } = require('./builderTools');
    const definition = { ...emptyDefinition('Batch'), aiWebSearch: { enabled: true } };
    const source = { kind: 'formula', expr: 'form.files' };
    const options = { sourceReport: true, webSearch: true, publicWebQueries: { kind: 'static', value: 'public catalogue' } };
    const action = {
        kind: 'sequence', background: true, recoverable: true, lockKey: { kind: 'formula', expr: 'form.operation' },
        steps: [
            { kind: 'ai_generate', prompt: 'Plan', resultVar: 'batches', sourceBatches: true, attachments: source },
            { kind: 'ai_generate', prompt: 'Summarize', resultVar: 'summary', ...options },
            { kind: 'ai_extract', source, resultVar: 'rows', schema: [{ name: 'title', type: 'string' }], ...options },
        ],
    };
    assert.ok(requiredSchemaVersion(definition) < 6);
    const draft = { userId: 'u_1', def: structuredClone(definition), dataModel: { tables: [] }, datasetIds: [] };
    const built = await applyToolCall('app_set_action', { action }, draft);
    assert.ok(built.actionId, JSON.stringify(built));
    const { stub, restore } = stubber();
    try {
        const { saves } = stubApp(stub, { definition });
        const call = (name, args) => mcpBuilder.callTool(name, { appId: 'app_1', ...args }, { userId: 'u_1' });
        const { result } = await call('app_set_action', { action });
        assert.ok(result.actionId, JSON.stringify(result));
        assert.equal(saves.length, 1);
        const stored = canonicalizeAppDefinition(saves[0][2]).def;
        assert.equal(stored.schemaVersion, 7);
        Object.assign(definition, stored);
        const read = await call('app_get_action', { ids: [result.actionId] });
        assert.ifError(read.result.error);
        for (const saved of [draft.def.actions[built.actionId], read.result.actions[result.actionId]]) {
            assert.equal(saved.recoverable, true);
            assert.deepEqual(saved.lockKey, action.lockKey);
            assert.equal(saved.steps[0].sourceBatches, true);
            for (const step of saved.steps.slice(1)) {
                assert.equal(step.sourceReport, true);
                assert.deepEqual(step.publicWebQueries, options.publicWebQueries);
            }
        }
        assert.equal(saves.length, 1, 'reading the action is read-only');
    } finally { restore(); }
});
