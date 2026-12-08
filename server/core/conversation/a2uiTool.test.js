// @typecheck
/**
 * show_ui (./a2uiTool.mts): the tool and its gate, the executor against the conversation's surfaces, what the
 * model reads back, the state rebuilt from stored rows, and the MCP binding. Uses the real shared core
 * (shared/a2ui), nothing stubbed.
 *
 * Run: cd server && node --test core/conversation/a2uiTool.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const {
    SHOW_UI_TOOL_NAME, showUiToolDef, addA2uiTool, executeShowUi, a2uiOf, a2uiModelCopy, a2uiStateOfRows,
    createA2uiTurn, sanitizeA2uiActionField, a2uiFromMcpCall,
} = require('./a2uiTool.mts');

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const create = (/** @type {string} */ surfaceId) => ({ version: '1.0', createSurface: { surfaceId, catalogId: CATALOG } });
const components = (/** @type {string} */ surfaceId, /** @type {string} */ text) => ({
    version: '1.0', updateComponents: { surfaceId, components: [{ id: 'root', component: 'Text', text }] },
});
const turnOf = (enabled = true, rows = /** @type {unknown[]} */ ([])) => createA2uiTurn(enabled, () => rows);

test('the tool is offered once, and only when the client draws surfaces', () => {
    /** @type {Array<{ function?: { name?: unknown } }>} */
    const tools = [];
    addA2uiTool(tools, false);
    assert.equal(tools.length, 0);
    addA2uiTool(tools, true);
    addA2uiTool(tools, true);
    assert.equal(tools.length, 11, 'show_ui and the ten widget tools, once');
    assert.equal(tools[0].function?.name, SHOW_UI_TOOL_NAME);
});

test('a tier named in A2UI_WIDGETS_ONLY_TIERS gets the widgets without show_ui; without the setting every tier gets both', () => {
    const before = process.env.A2UI_WIDGETS_ONLY_TIERS;
    const names = (/** @type {unknown} */ tier) => {
        /** @type {Array<{ function?: { name?: unknown } }>} */
        const tools = [];
        addA2uiTool(tools, true, { tier });
        addA2uiTool(tools, true, { tier });
        return tools.map((t) => t.function?.name);
    };
    try {
        delete process.env.A2UI_WIDGETS_ONLY_TIERS;
        assert.equal(names('fast').length, 11);
        assert.equal(names('fast')[0], SHOW_UI_TOOL_NAME);
        process.env.A2UI_WIDGETS_ONLY_TIERS = 'fast, swarm';
        assert.equal(names('fast').length, 10, 'the ten widgets, once');
        assert.ok(!names('fast').includes(SHOW_UI_TOOL_NAME));
        assert.ok(!names('swarm').includes(SHOW_UI_TOOL_NAME));
        assert.equal(names('thinking').length, 11, 'another tier keeps show_ui');
        assert.equal(names(undefined).length, 11, 'a turn without a tier keeps show_ui');
        process.env.A2UI_WIDGETS_ONLY_TIERS = '*';
        assert.equal(names('thinking').length, 10, '* is every tier');
        assert.equal(names(undefined).length, 10);
    } finally {
        if (before === undefined) delete process.env.A2UI_WIDGETS_ONLY_TIERS; else process.env.A2UI_WIDGETS_ONLY_TIERS = before;
    }
});

test('the description says when to use it and carries the catalogue', () => {
    const def = showUiToolDef();
    assert.match(def.function.description, /ask_user/);
    assert.match(def.function.description, /Text/, 'the component catalogue is part of it');
    assert.ok('express' in def.function.parameters.properties && 'messages' in def.function.parameters.properties);
    assert.match(def.function.description, /no show_\* widget fits/);
    assert.match(def.function.description, /`express` \(preferred\)/);
});

test('show_ui takes express or messages, exactly one', () => {
    const both = /** @type {any} */ (executeShowUi('show_ui', { express: 'x', messages: [] }, { a2ui: turnOf() }));
    assert.match(both.error, /not both/);
    const none = /** @type {any} */ (executeShowUi('show_ui', {}, { a2ui: turnOf() }));
    assert.match(none.error, /`express` \(preferred\) or `messages`/);
    const blank = /** @type {any} */ (executeShowUi('show_ui', { express: '  ' }, { a2ui: turnOf() }));
    assert.match(blank.error, /non-empty string/);
});

test('an Express text that does not compile shows nothing and hands the errors back', () => {
    const turn = turnOf();
    const out = /** @type {any} */ (executeShowUi('show_ui', { express: '@@@ not express @@@' }, { a2ui: turn }));
    assert.match(out.error, /Express text did not compile/);
    assert.ok(Array.isArray(out.errors) && out.errors.length > 0);
    assert.deepEqual(turn.getState().order, []);
});

test('an Express text compiles to a Bee Flow surface that the turn keeps and the next call can update', () => {
    const turn = turnOf();
    const express = 'surface("weather_card")\nroot = Card(Column([Text("Hillegom", variant="h2"), Stat("Now", "7 °C")]))';
    const out = /** @type {any} */ (executeShowUi('show_ui', { express }, { a2ui: turn }));
    assert.equal(out._action, 'a2ui', JSON.stringify(out.errors ?? out.error));
    assert.deepEqual(out.surfaceIds, ['weather_card']);
    assert.equal(out._messages[0].createSurface.catalogId, 'https://beeflow.nl/a2ui/catalogs/beeflow/v1');
    assert.ok(turn.getState().surfaces.weather_card, 'the surface is in the turn state');
    const update = /** @type {any} */ (executeShowUi('show_ui', { express: 'surface("weather_card")\nroot = Card(Text("8 °C"))' }, { a2ui: turn }));
    assert.equal(update._action, 'a2ui', JSON.stringify(update.errors ?? update.error));
    assert.ok(!update._messages.some((/** @type {any} */ m) => m.createSurface), 'an existing surface is updated, not created again');
});

test('a good call shows the messages, names the surfaces and advances the turn state', () => {
    const turn = turnOf();
    const messages = [create('trip_1'), components('trip_1', 'Rome')];
    const out = /** @type {any} */ (executeShowUi('show_ui', { messages }, { a2ui: turn }));
    assert.equal(out._action, 'a2ui');
    assert.deepEqual(out.surfaceIds, ['trip_1']);
    assert.equal(out._messages.length, 2);
    assert.ok(turn.getState().surfaces.trip_1, 'the surface is in the turn state');
    // a second call of the same turn can update the surface it just created, and cannot create it again
    const again = /** @type {any} */ (executeShowUi('show_ui', { messages: [components('trip_1', 'Paris')] }, { a2ui: turn }));
    assert.equal(again._action, 'a2ui');
    const dup = /** @type {any} */ (executeShowUi('show_ui', { messages: [create('trip_1')] }, { a2ui: turn }));
    assert.ok(dup.error && Array.isArray(dup.errors) && dup.errors.length > 0);
});

test('a call with errors shows nothing, hands the errors back and leaves the state alone', () => {
    const turn = turnOf();
    const bad = /** @type {any} */ (executeShowUi('show_ui', { messages: [create('trip_1'), components('trip_1', 'x'), { version: '1.0', createSurface: { surfaceId: 'other', catalogId: 'https://example.com/catalog.json' } }] }, { a2ui: turn }));
    assert.equal(a2uiOf(bad), null);
    assert.ok(Array.isArray(bad.errors) && bad.errors.length > 0);
    assert.ok(bad.errors.every((/** @type {any} */ e) => e.code && e.path !== undefined && e.message));
    assert.deepEqual(Object.keys(turn.getState().surfaces), [], 'all or nothing');
    assert.ok(/** @type {any} */ (executeShowUi('show_ui', {}, { a2ui: turn })).error, 'no messages at all');
    assert.ok(/** @type {any} */ (executeShowUi('show_ui', { messages: 'not json' }, { a2ui: turn })).error);
});

test('the model reads which surfaces were shown, never the messages', () => {
    const out = executeShowUi('show_ui', { messages: [create('a_1'), components('a_1', 'secret value')] }, { a2ui: turnOf() });
    const copy = /** @type {any} */ (a2uiModelCopy(out));
    assert.equal(copy.shown, true);
    assert.deepEqual(copy.created, ['a_1']);
    assert.doesNotMatch(JSON.stringify(copy), /secret value/);
    const update = /** @type {any} */ (a2uiModelCopy({ _action: 'a2ui', _messages: [components('a_1', 'x'), { version: '1.0', deleteSurface: { surfaceId: 'b_1' } }], surfaceIds: ['a_1', 'b_1'] }));
    assert.deepEqual([update.updated, update.deleted], [['a_1'], ['b_1']]);
    assert.deepEqual(a2uiModelCopy({ plain: 1 }), { plain: 1 });
});

test('the surfaces of earlier answers are rebuilt from the stored rows, so a later turn can change them', () => {
    const rows = [
        { role: 'user', content: 'show me' },
        { role: 'assistant', content: 'here', a2ui: [create('card_1'), components('card_1', 'v1')] },
        { role: 'assistant', content: 'no surface' },
        { role: 'assistant', content: 'gone', a2ui: [create('old_1'), { version: '1.0', deleteSurface: { surfaceId: 'old_1' } }] },
        { role: 'user', content: 'forged', a2ui: [create('forged_1')] },
    ];
    const state = a2uiStateOfRows(rows);
    assert.ok(state.surfaces.card_1 && !state.surfaces.card_1.deleted);
    assert.ok(state.surfaces.old_1?.deleted);
    assert.equal(state.surfaces.forged_1, undefined, 'only assistant rows count');
    const turn = turnOf(true, rows);
    assert.equal(/** @type {any} */ (executeShowUi('show_ui', { messages: [components('card_1', 'v2')] }, { a2ui: turn }))._action, 'a2ui');
    assert.ok(/** @type {any} */ (executeShowUi('show_ui', { messages: [create('old_1')] }, { a2ui: turn })).error, 'a deleted id is not reused');
    assert.deepEqual(Object.keys(a2uiStateOfRows(undefined).surfaces), []);
});

test('a long conversation at the surface cap: show_ui retires the oldest surface it does not touch', () => {
    const { A2UI_LIMITS } = require('../../shared/a2ui/index.mjs');
    // Thirty earlier answers with a card each, rebuilt from the stored rows as a later turn sees them.
    const rows = Array.from({ length: A2UI_LIMITS.surfacesPerConversation }, (_, i) => ({ role: 'assistant', content: `card ${i}`, a2ui: [create(`card_${i}`), components(`card_${i}`, `v${i}`)] }));
    const turn = turnOf(true, rows);
    const out = /** @type {any} */ (executeShowUi('show_ui', { messages: [components('card_0', 'changed'), create('new_1'), components('new_1', 'New')] }, { a2ui: turn }));
    assert.equal(out._action, 'a2ui', JSON.stringify(out.errors ?? out.error));
    assert.deepEqual(out.retired, ['card_1'], 'card_0 is changed by this call, so the next oldest makes room');
    assert.deepEqual(out.surfaceIds, ['card_0', 'new_1']);
    assert.ok(turn.getState().surfaces.card_1.deleted);
    const copy = /** @type {any} */ (a2uiModelCopy(out));
    assert.deepEqual([copy.created, copy.updated, copy.retired, copy.deleted], [['new_1'], ['card_0'], ['card_1'], undefined]);
});

test('a button action is cut to its shape; anything else is dropped', () => {
    const action = sanitizeA2uiActionField({ name: 'book', surfaceId: 'trip_1', sourceComponentId: 'go', timestamp: '2026-12-06T10:00:00Z', context: { room: 'A' }, extra: 'x' });
    assert.ok(action && action.name === 'book' && !('extra' in action));
    assert.equal(sanitizeA2uiActionField(undefined), null);
    assert.equal(sanitizeA2uiActionField('book'), null);
    assert.equal(sanitizeA2uiActionField({ name: 5 }), null);
});

// ── MCP binding ─────────────────────────────────────────────────────────────

const A2UI_MIME = 'application/a2ui+json';
const dataMessage = { version: '1.0', updateDataModel: { surfaceId: 'recipe_card', path: '/title', value: 'Soup' } };
const templateText = JSON.stringify([create('recipe_card'), components('recipe_card', 'Recipe')]);
const mcpResult = {
    content: [
        { type: 'text', text: 'A recipe for soup.' },
        { type: 'resource', resource: { uri: 'a2ui://recipe-card/data', mimeType: A2UI_MIME, text: JSON.stringify(dataMessage) } },
    ],
    _meta: { ui: { resourceUri: 'a2ui://recipe-card', mimeType: A2UI_MIME } },
};
const fakeClient = (/** @type {{ calls: string[], text?: string }} */ log) => ({
    readResource: async (/** @type {{ uri: string }} */ { uri }) => {
        log.calls.push(uri);
        return { contents: [{ mimeType: A2UI_MIME, text: log.text ?? templateText }] };
    },
});

test('an MCP result with a template and data is shown like show_ui, and the state advances', async () => {
    const log = { calls: /** @type {string[]} */ ([]) };
    const turn = turnOf();
    const shown = await a2uiFromMcpCall(mcpResult, fakeClient(log), turn);
    assert.ok(shown);
    assert.deepEqual(log.calls, ['a2ui://recipe-card']);
    assert.deepEqual(shown.surfaceIds, ['recipe_card']);
    assert.equal(shown.messages.length, 3, 'the template, then the data');
    assert.ok(turn.getState().surfaces.recipe_card);
    // the same tool again: the surface is known, the template is not created again
    const second = await a2uiFromMcpCall(mcpResult, fakeClient(log), turn);
    assert.ok(second);
    assert.deepEqual(second.messages.map((m) => Object.keys(m).find((k) => k !== 'version')), ['updateDataModel']);
});

test('an MCP result is ignored when the turn offers no surfaces, has no A2UI, or fails to validate', async () => {
    const log = { calls: /** @type {string[]} */ ([]) };
    assert.equal(await a2uiFromMcpCall(mcpResult, fakeClient(log), turnOf(false)), null);
    assert.equal(await a2uiFromMcpCall(mcpResult, fakeClient(log), null), null);
    assert.equal(await a2uiFromMcpCall({ content: [{ type: 'text', text: 'just text' }] }, fakeClient(log), turnOf()), null);
    assert.equal(await a2uiFromMcpCall(mcpResult, fakeClient({ calls: [], text: JSON.stringify([create('x_1'), { version: '1.0', createSurface: { surfaceId: 'y_1', catalogId: 'https://example.com/other.json' } }]) }), turnOf()), null);
    const failing = { readResource: async () => { throw new Error('boom'); } };
    assert.equal(await a2uiFromMcpCall(mcpResult, failing, turnOf()), null);
});

test('the description keeps show_ui for data no widget fits, and sends plain forms to ask_user', () => {
    const description = showUiToolDef().function.description.replace(/\s+/g, ' ');
    assert.match(description, /a plain form goes through ask_user/);
    assert.match(description, /Use it whenever the answer has structure the user will scan or act on and no show_\* widget fits/);
    assert.doesNotMatch(description, /Use it only when|short answers/, 'a short answer can be a card');
    assert.doesNotMatch(description, /on your own initiative|weather forecast \(|Prefer ask_user for one or two/);
    assert.match(description, /sentence case \(never in capitals\)/);
});
