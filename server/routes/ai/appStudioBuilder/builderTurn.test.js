'use strict';
/**
 * The AI builder for a builder of the app (not its owner), over the real POST /builder/stream behind
 * its real gates, on PGlite (testUtils/studioAppBuilders.js). Only the model is scripted: the
 * adapter and the model choice are swapped on their modules before the route loads.
 *
 *   - a builder's turn loads the owner's draft and saves what a builder may change, as that builder;
 *   - what the owner must confirm (removing a table with its values) waits for the owner as a pending
 *     change, exactly like the builder's hand change, and the person is told so in a chat line;
 *   - an owner's tool (the app roles) answers the plain owner-only sentence, by key;
 *   - the owner's saved conversation is not touched; a stranger gets the 404 of an unknown app.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/appStudioBuilder/builderTurn.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';
process.env.STUDIO_APP_DESIGN_BRIEF = 'off';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { useBuilderOrg, OWNER, BUILDER, OUTSIDER } = require('../../../testUtils/studioAppBuilders');

const org = useBuilderOrg();

/** @type {Array<(onEvent: (type: string, data: unknown) => void) => void>} */
const script = [];
const call = (id, name, input) => (onEvent) => { onEvent('tool_use', { id, name, input }); onEvent('done', { prompt_tokens: 10, completion_tokens: 5 }); };
const say = (text) => (onEvent) => { onEvent('text', { text }); onEvent('done', { prompt_tokens: 10, completion_tokens: 5 }); };

/** What each model round was given: the messages, their roles past the system lines, and the names of the tools on its menu. */
const seen = [];
// The model's side only: the scripted adapter, and the model choice that names it.
require('../../../core/providers').getAdapter = () => ({
    supportsVision: () => false,
    async stream(_key, _url, _model, messages, options, onEvent) {
        seen.push({ text: JSON.stringify(messages), roles: messages.filter((m) => m.role !== 'system').map((m) => m.role), tools: (options.tools || []).map((t) => t.function.name) });
        (script.shift() ?? say('Done.'))(onEvent);
    },
});
// The owner's automations, as the store answers them per person.
require('../../../stores/automationStore').getAutomationsForUser = async (userId) => (userId === OWNER.id
    ? [{ id: 'auto_owner', title: 'Owner flow', isActive: true, definition: { trigger: { kind: 'manual' } } }] : []);
require('../../../usecases/ai/appStudioBuilder/modelSelection').resolveBuilderModel = async () => ({
    resolvedTier: 'thinking', modelId: 'scripted-model', tier: {}, cfg: { providerType: 'mock', url: '', apiKey: 'k' },
});

let appId = '';
/** @type {ReturnType<typeof org.serve>} */
let api;
/** @type {ReturnType<typeof org.serve>} */
let builderApi;

/** The SSE events of one turn. */
function eventsOf(text) {
    return text.split('\n\n').map((block) => {
        const ev = /^event: (.+)$/m.exec(block);
        const data = /^data: (.+)$/m.exec(block);
        return ev && data ? { event: ev[1], data: JSON.parse(data[1]) } : null;
    }).filter(Boolean);
}

const turn = (user, message) => builderApi.call('POST', '/api/studio-apps/builder/stream', { user, body: { appId, message } });

before(async () => {
    appId = await org.setup({ definition: { screens: [{ id: 'home', name: 'Home', sections: [] }], actions: {} } });
    // Stored in the canonical shape, as the designer stores a model.
    await require('../../../stores/studioAppDataStore').saveDataModel(appId, OWNER.id, require('../../../appStudio/dataModel').canonicalizeDataModel({
        roles: [], roleMapping: { default: 'app', byGroup: {} },
        tables: [{ id: 'tbl_deals', key: 'deals', name: 'Deals', fields: [{ id: 'fld_title', key: 'title', type: 'text' }] },
            { id: 'tbl_notes', key: 'notes', name: 'Notes', fields: [{ id: 'fld_size', key: 'size', type: 'text' }] }],
    }).model);
    await require('../../../stores/studioAppStore').setBuilderSession(appId, OWNER.id, { sessionId: 'as_owner', appId, messages: [{ role: 'user', content: 'the owner asked this' }] });
    api = org.serve(require('../../studioApps'));
    const added = await api.call('POST', `/api/studio-apps/${appId}/builders`, { user: OWNER, body: { userId: BUILDER.id } });
    assert.equal(added.status, 201, added.text);
    const mount = express.Router();
    mount.use('/builder', require('../appStudioBuilder'));
    builderApi = org.serve(mount);
}, { timeout: 120_000 });
after(() => org.close());

test('a builder\'s turn builds within a builder\'s rights: a screen is saved, removing a table waits for the owner, the roles are the owner\'s', async () => {
    script.push(
        call('c1', 'app_add_screen', { name: 'Pipeline' }),
        call('c2', 'app_remove_table', { tableId: 'tbl_deals' }),
        call('c3', 'app_set_roles', { roles: [{ key: 'sales', label: 'Sales' }] }),
        say('Added the screen.'),
    );
    const res = await turn(BUILDER, 'Add a pipeline screen, drop the deals table and add a sales role');
    assert.equal(res.status, 200, res.text);
    const events = eventsOf(res.text);
    assert.equal(events.find((e) => e.event === 'error'), undefined, res.text);
    const steps = Object.fromEntries(events.filter((e) => e.event === 'tool_call').map((e) => [e.data.name, e.data]));
    assert.equal(steps.app_add_screen.ok, true);
    assert.match(steps.app_remove_table.summary, /^Waits for the owner: Table tbl_deals — The table and its rows stay until the owner/, 'the step row does not say done');
    assert.ok(JSON.parse(steps.app_remove_table.result).waitsForOwner.length, 'the model reads that it waits');
    assert.equal(steps.app_set_roles.ok, false);
    assert.equal(steps.app_set_roles.error, 'Only the owner of this app can do that.', 'the plain owner-only sentence');
    assert.deepEqual(JSON.parse(steps.app_set_roles.result).msg, { key: 'studio_builders.owner_only' });

    const app = await require('../../../stores/studioAppStore').getStudioApp(appId);
    assert.ok(app.definition.screens.some((s) => s.name === 'Pipeline'), 'the builder\'s screen is saved');
    const model = (await require('../../../stores/studioAppDataStore').getDataModel(appId, OWNER.id)).model;
    assert.ok(model.tables.some((t) => t.id === 'tbl_deals'), 'the table and its values stay until the owner confirms');
    assert.deepEqual(model.roles, [], 'no role was made');

    const waiting = await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER });
    assert.equal(waiting.status, 200, waiting.text);
    const held = waiting.body.changes.find((c) => c.part === 'model:table:tbl_deals');
    assert.ok(held, JSON.stringify(waiting.body.changes));
    assert.equal(held.createdBy, BUILDER.id, 'it waits as the builder\'s change');
    assert.deepEqual(waiting.body.changes.map((c) => c.part), ['model:table:tbl_deals'], 'a screen added to an app stored before the canonical shape holds nothing');
    const lines = events.filter((e) => e.event === 'message').map((e) => e.data.content).join('');
    assert.match(lines, /This change waits for the owner of the app/, 'the person is told at once');

    const session = await require('../../../stores/studioAppStore').getBuilderSession(appId, OWNER.id);
    assert.equal(session.messages[0].content, 'the owner asked this', 'the owner\'s conversation is untouched');
});

test('a builder keeps a conversation of their own: the next turn reads it, a reload shows it, the owner\'s stays the owner\'s', async () => {
    seen.length = 0;
    const res = await turn(BUILDER, 'What did we change?');
    assert.equal(res.status, 200, res.text);
    assert.match(seen[0].text, /Add a pipeline screen/, 'the model reads the builder\'s earlier turn');
    const mine = await builderApi.call('GET', `/api/studio-apps/builder/session/${appId}`, { user: BUILDER });
    assert.equal(mine.status, 200, mine.text);
    assert.deepEqual(mine.body.snapshot.messages.filter((m) => m.role === 'user').map((m) => m.content).slice(-2), ['Add a pipeline screen, drop the deals table and add a sales role', 'What did we change?']);
    assert.equal((await require('../../../stores/studioAppStore').getBuilderSession(appId, OWNER.id)).messages.length, 1, 'the owner\'s conversation is untouched');
});

test('a builder\'s turn checks an action against the owner\'s automations, offers only a builder\'s tools, and never lists the owner\'s automations', async () => {
    seen.length = 0;
    script.push(call('a1', 'app_set_action', { action: { kind: 'run_automation', automationId: 'auto_owner' } }), say('Wired.'));
    const res = await turn(BUILDER, 'Run the owner flow from a button');
    const step = eventsOf(res.text).find((e) => e.event === 'tool_call' && e.data.name === 'app_set_action');
    assert.equal(step.data.ok, true, step.data.error);
    assert.ok(seen[0].tools.includes('app_add_screen') && !seen[0].tools.includes('app_set_roles'), seen[0].tools.join());
    assert.match(seen[0].text, /BUILDER TURN/);
    // A request for the owner's part (a role) is said plainly, in the person's language, never as a missing tool.
    assert.match(seen[0].text, /the owner of the app does that part, so the person asks the owner/);
    assert.match(seen[0].text, /Answer in the language the person writes in/);
    assert.doesNotMatch(seen[0].text, /Owner flow/, 'the owner\'s list is not shown to a builder');
});

test('a builder\'s turn draws no code component, writes no test data or test and runs no test: each is the owner\'s, and none is offered', async () => {
    seen.length = 0;
    const OWNERS = {
        app_code_render: { component: 'Card', values: {} },
        app_propose_test_data: {},
        app_upsert_test_data: { rows: { tbl_deals: [{ title: 'Seed' }] } },
        app_upsert_test: { kind: 'component', target: { component: 'Card' }, name: 'shows', spec: { values: {}, expect: [{ path: 'text', op: 'contains', value: 'x' }] } },
        app_run_tests: {},
        app_propose_baseline: { testId: 'sat_none' },
    };
    script.push(...Object.entries(OWNERS).map(([name, input], i) => call(`o${i}`, name, input)), say('Left to the owner.'));
    const res = await turn(BUILDER, 'Draw the card, write test data and run the tests');
    assert.equal(res.status, 200, res.text);
    const steps = Object.fromEntries(eventsOf(res.text).filter((e) => e.event === 'tool_call').map((e) => [e.data.name, e.data]));
    for (const name of Object.keys(OWNERS)) {
        assert.equal(steps[name]?.ok, false, name);
        assert.deepEqual(JSON.parse(steps[name].result).msg, { key: 'studio_builders.owner_only' }, name);
        assert.ok(!seen[0].tools.includes(name), `${name} is not on a builder's menu`);
    }
    assert.deepEqual(await require('../../../appStudio/goLive/twinDeps.mts').fixtureStore().listFixtures(appId), [], 'nothing reached the test data');
    const tests = await api.call('GET', `/api/studio-apps/${appId}/tests`, { user: OWNER });
    assert.deepEqual([tests.status, tests.body.tests], [200, []], 'no test was written');
});

test('a builder\'s type change that empties values the type cannot hold waits for the owner with that reason', async () => {
    script.push(call('t1', 'app_upsert_table', { tableId: 'tbl_notes', key: 'notes', name: 'Notes', fields: [{ key: 'size', type: 'number' }], onUnconvertible: 'clear' }), say('Changed.'));
    const res = await turn(BUILDER, 'Make size a number and empty what does not fit');
    assert.equal(eventsOf(res.text).find((e) => e.event === 'tool_call' && e.data.name === 'app_upsert_table').data.ok, true);
    const waiting = await api.call('GET', `/api/studio-apps/${appId}/pending-changes`, { user: OWNER });
    const held = waiting.body.changes.find((c) => c.part === 'model:table:tbl_notes');
    assert.ok(held, JSON.stringify(waiting.body.changes));
    assert.match(JSON.stringify(held.reasons), /the stored values that do not fit the new type are cleared/);
});

test('the owner\'s turn saves at once, and a stranger finds no app', async () => {
    script.push(call('o1', 'app_add_screen', { name: 'Owner screen' }), say('Done.'));
    const own = await turn(OWNER, 'Add a screen');
    assert.equal(own.status, 200, own.text);
    const app = await require('../../../stores/studioAppStore').getStudioApp(appId);
    assert.ok(app.definition.screens.some((s) => s.name === 'Owner screen'));
    const stranger = await turn(OUTSIDER, 'Add a screen');
    assert.equal(stranger.status, 404, stranger.text);
});

test('over MCP a builder is told plainly that only the owner builds there; a stranger still finds no app', async () => {
    const { loadDraft } = require('../../../appStudio/mcpBuilder');
    assert.ok((await loadDraft(appId, OWNER.id)).draftWrap, 'the owner builds over MCP');
    assert.match((await loadDraft(appId, BUILDER.id)).error, /^Only the owner of this app can build it over MCP\. You are a builder of this app/);
    assert.match((await loadDraft(appId, OUTSIDER.id)).error, /not found/);
    // The owner's tools that take no draft (the run log): the plain sentence for a builder too.
    const { listRuns } = require('../../../appStudio/mcpRunLog.mts');
    assert.match((await listRuns({ appId }, BUILDER.id)).error, /^Only the owner of this app can use this tool over MCP/);
    assert.match((await listRuns({ appId }, OUTSIDER.id)).error, /not found/);
});

test('a turn that ran steps without text keeps them in the saved conversation over the next turns, and the model reads a line that names them', async () => {
    const stepsOnly = { role: 'assistant', content: '', toolCalls: [{ name: 'app_add_screen', ok: true, summary: 'Added screen Pipeline' }] };
    await require('../../../stores/studioAppStore').setBuilderSessionOf(appId, BUILDER.id, { sessionId: 'as_steps', appId, messages: [{ role: 'user', content: 'Add a pipeline screen' }, stepsOnly] });
    seen.length = 0;
    assert.equal((await turn(BUILDER, 'And a reports screen')).status, 200);
    assert.deepEqual(seen[0].roles.slice(-3), ['user', 'assistant', 'user'], 'no two user lines in a row');
    assert.match(seen[0].text, /\(No reply text this turn; it ran: app_add_screen\.\)/);
    const kept = (await require('../../../stores/studioAppStore').getBuilderSessionOf(appId, BUILDER.id)).messages;
    assert.deepEqual(kept.map((m) => m.role), ['user', 'assistant', 'user', 'assistant'], 'the steps-only line outlives the next turn');
    assert.deepEqual(kept[1], stepsOnly, 'with its step rows');
});
