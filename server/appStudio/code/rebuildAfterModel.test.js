'use strict';
/**
 * After a data model save the product builds the app's code again (./rebuildAfterModel.mts): the
 * pinned tree against the new model, once per app at a time, within the owner's build budget, and
 * only once the save's check let it through. The store on PGlite.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/code/rebuildAfterModel.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { buildAppCode, expectedBuildId, pinOf } = require('./buildWorker.mts');
const { rebuildForModel, queueCodeRebuild, withCodeRebuild } = require('./rebuildAfterModel.mts');
const { toolchain } = require('./typecheck.mts');
const { timelineApp, ORDERS_MODEL, TIMELINE_DECL, TIMELINE_FILES, pgliteCodeStore } = require('./code.testkit.mts');

const needsTsc = { skip: 'error' in toolchain() && 'TypeScript 7 is not installed' };
let kit;
before(async () => { kit = await pgliteCodeStore(); });
after(async () => { await kit.close(); });

/** OrderTimeline reading the orders table itself: its row type follows the data model. */
const tableApp = () => {
    const decl = structuredClone(TIMELINE_DECL);
    decl.props.orders.shape = { table: 'tbl_orders' };
    return timelineApp([], { codeComponents: { OrderTimeline: decl } });
};
const withNote = (model) => ({ tables: model.tables.map((t) => (t.id === 'tbl_orders' ? { ...t, fields: [...t.fields, { key: 'note', type: 'text' }] } : t)) });

function depsFor(def, model, over = {}) {
    return {
        getApp: async () => ({ id: 'app_a', userId: 'u_owner', organizationId: 'org_a', definition: def }),
        dataModel: async () => model,
        codeOff: async () => null,
        overBudget: async () => null,
        store: () => kit.store,
        ...over,
    };
}

test('a model save that changes what the code reads builds the pinned tree again; the build then matches the new model', needsTsc, async () => {
    await kit.writeAll('app_a', TIMELINE_FILES);
    const def = tableApp();
    const first = await buildAppCode({ appId: 'app_a', orgId: 'org_a', def, dataModel: ORDERS_MODEL, userId: 'u_owner', store: kit.store });
    assert.equal(first.status, 'ok', JSON.stringify(first.diagnostics));
    def.code = pinOf(first);
    // An edit in the working tree after the build: the rebuild builds what the draft pins, not this.
    await kit.store.writeFile({ orgId: 'org_a', appId: 'app_a', path: 'lib/sum.ts', text: 'export const broken: number = "x";\n', userId: 'u', origin: 'person' });

    const model = withNote(ORDERS_MODEL);
    const expected = expectedBuildId(def, model);
    assert.notEqual(expected, first.buildId, 'the new field changes the row type the code is checked against');
    assert.equal(await rebuildForModel('app_a', depsFor(def, model, { overBudget: async () => 'over' })), 'over_budget', 'the budget holds');
    assert.equal(await kit.store.getBuild('app_a', expected), null);
    assert.equal(await rebuildForModel('app_a', depsFor(def, model, { codeOff: async () => 'Off here.' })), 'off');
    assert.equal(await rebuildForModel('app_a', depsFor(def, model)), 'built');
    const rebuilt = await kit.store.getBuild('app_a', expected);
    assert.equal(rebuilt.status, 'ok', JSON.stringify(rebuilt.diagnostics));
    assert.equal(rebuilt.treeHash, def.code.tree, 'the pinned tree, not the working tree');
    assert.equal(await rebuildForModel('app_a', depsFor(def, model)), 'current', 'nothing left to build');
    assert.equal(await rebuildForModel('app_a', depsFor(timelineApp(), model)), 'no_code', 'an app whose code was never built waits for its first build');
});

test('one rebuild per app at a time; a save while it runs asks for exactly one more', async () => {
    let calls = 0;
    let release = () => {};
    const gate = new Promise((resolve) => { release = resolve; });
    const deps = depsFor(null, null, { getApp: async () => { calls += 1; await gate; return null; } });
    const first = queueCodeRebuild('app_q', deps);
    const second = queueCodeRebuild('app_q', deps);
    const third = queueCodeRebuild('app_q', deps);
    assert.equal(second, first);
    assert.equal(third, first);
    release();
    await first;
    assert.equal(calls, 2, 'the first run and one more for the saves that came during it');
    await queueCodeRebuild('app_q', deps);
    assert.equal(calls, 3, 'a later save starts a new run');
});

test('the rebuild runs after the commit of a save the check lets through, never for a refused one', async () => {
    const queued = [];
    const queue = async (appId) => { queued.push(appId); };
    const refusal = { status: 409, code: 'golive.ack_needed', message: 'Confirm.', details: {} };
    assert.equal(await withCodeRebuild({ appId: 'app_a' }, async () => refusal, queue), refusal);

    const passed = await withCodeRebuild({ appId: 'app_a' }, async () => null, queue);
    assert.deepEqual(queued, [], 'nothing runs before the commit');
    await passed.after();
    assert.deepEqual(queued, ['app_a']);

    const order = [];
    const kept = await withCodeRebuild({ appId: 'app_b' }, async () => ({ ok: true, after: async () => { order.push('reasons'); } }), async (id) => { order.push(`rebuild ${id}`); });
    await kept.after();
    assert.deepEqual(order, ['reasons', 'rebuild app_b'], 'what the check keeps runs first');
});
