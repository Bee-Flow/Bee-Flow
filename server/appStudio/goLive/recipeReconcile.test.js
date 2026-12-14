'use strict';

/**
 * The comparison of a changed recipe with the live table, before the swap, on the real Postgres app
 * engine (PGlite) through the real refresh: a recipe that moves 2 of 120 groups is shown as counts
 * before the swap and, under block and warn, holds the new rows exactly as a failing block check does
 * (the live table stays, the candidate waits for its owner); under off the run says it; the same recipe
 * is not compared; nothing is left behind when the held rows are turned down; the sentence holds counts,
 * never a value.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/goLive/recipeReconcile.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { useWarehouseApp, RAW, SOURCE, withEnv } = require('../warehouse/warehouseApp.testkit');
const { runLoadJob } = require('../warehouse/loadRun.mts');
const { runRefreshJob, rejectHeld, hasHeld } = require('../warehouse/refreshRun.mts');
const { _unregisterBeforeSwap, registerBeforeSwap } = require('../warehouse/shadowSwap.mts');
const { reconcileBeforeSwap, recipeHashOf, aboveThreshold, publishCounts, publishCountsOf } = require('./recipeReconcile.mts');

const MODEL_TABLE = {
    id: 'tbl_mod001', key: 'contacts', name: 'Contacts', layer: 'model',
    access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: RAW.id }], refresh: 'manual' },
    fields: [{ id: 'fm_email', key: 'email', type: 'text' }, { id: 'fm_amount', key: 'amount', type: 'number' }],
};
const CHANGED = { ...MODEL_TABLE, recipe: { steps: [{ from: RAW.id }, { filter: { match: 'all', filters: [{ field: 'amount', op: 'neq', value: 5 }, { field: 'amount', op: 'neq', value: 6 }] } }], refresh: 'manual' } };
const wh = useWarehouseApp(test, { model: { modelVersion: 2, tables: [RAW, MODEL_TABLE], connectors: [SOURCE] } });

const modelOf = (table) => ({ modelVersion: 2, tables: [RAW, table], connectors: [SOURCE] });
function deps(table) {
    return {
        getApp: async () => wh.app, getModel: async () => modelOf(table),
        transaction: (app, fn) => wh.transaction(app, fn),
        setCount: async () => {}, bumpVersion: async () => {}, wait: async () => {},
        enqueue: async () => ({ jobId: '1', existing: false }),
    };
}
let seq = 500;
const job = (trigger = 'manual') => ({ ...wh.job(String(seq++)), kind: 'refresh', tableId: MODEL_TABLE.id, sourceId: null, trigger });
const count = async () => Number((await wh.query('SELECT count(*) AS n FROM "contacts"'))[0].n);

/** The default hook asks the app's stored policy; the test says which policy it is. */
function underPolicy(policy) {
    _unregisterBeforeSwap('recipe_reconcile');
    registerBeforeSwap({ name: 'recipe_reconcile', owner: 'test', check: (c) => reconcileBeforeSwap(c, { policyOf: async () => policy }) });
}

async function liveWith120(policy) {
    underPolicy(policy);
    await wh.open();
    await runLoadJob(wh.job('1'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 120)));
    assert.equal((await runRefreshJob(job(), wh.ctx(), deps(MODEL_TABLE))).status, 'done');
    assert.equal(await count(), 120);
}

test('under block a recipe that moves 2 of 120 groups holds the swap: counts only, the live table stays, the candidate waits', async () => {
    await liveWith120('block');
    const held = await runRefreshJob(job(), wh.ctx(), deps(CHANGED));
    assert.equal(held.status, 'failed');
    assert.equal(held.errorCode, 'check_held', 'the same hold as a failing block check');
    assert.match(held.error, /gives 118 rows where the live table has 120, and 2 of 120 groups differ/);
    assert.doesNotMatch(held.error, /example\.test|k000/, 'counts, never a value');
    assert.equal(await count(), 120, 'the old table stays');
    assert.equal(await hasHeld(wh.app, MODEL_TABLE.id, deps(MODEL_TABLE)), true);
    // Turned down: nothing is left behind.
    assert.equal(await rejectHeld(wh.app, MODEL_TABLE.id, deps(MODEL_TABLE)), true);
    assert.deepEqual((await wh.schemaTables()).filter((t) => t.includes('next')), []);
    assert.equal(await count(), 120);
});

test('under warn the same hold asks for one OK; after it the new rows take the place', async () => {
    await liveWith120('warn');
    const held = await runRefreshJob(job(), wh.ctx(), deps(CHANGED));
    assert.equal(held.errorCode, 'check_held');
    assert.match(held.error, /One OK of the owner/);
    assert.equal(await count(), 120);
    const through = await runRefreshJob(job('approved'), wh.ctx(), deps(CHANGED));
    assert.equal(through.status, 'done', JSON.stringify(through));
    assert.equal(await count(), 118);
});

test('under off the swap goes on and the run says what differed', async () => {
    await liveWith120('off');
    const answer = await runRefreshJob(job(), wh.ctx(), deps(CHANGED));
    assert.equal(answer.status, 'done');
    assert.equal(answer.errorCode, 'swap_noted');
    assert.match(answer.error, /2 of 120 groups differ/);
    assert.equal(await count(), 118);
});

test('the same recipe is a refresh of new data and is not compared; a tolerance lets a small difference through', async () => {
    await liveWith120('block');
    await runLoadJob(wh.job('2'), wh.ctx(), wh.loadDeps(wh.pagedSource(1, 120, 1000)));
    assert.equal((await runRefreshJob(job(), wh.ctx(), deps(MODEL_TABLE))).status, 'done', 'new data, same recipe');
    await withEnv({ STUDIO_APP_RECONCILE_TOLERANCE_PCT: '5' }, async () => {
        const answer = await runRefreshJob(job(), wh.ctx(), deps(CHANGED));
        assert.equal(answer.status, 'done', JSON.stringify(answer));
    });
});

test('a recipe that adds a column starts a new baseline: the new rows take the place, nothing is held', async () => {
    await liveWith120('block');
    const added = {
        ...MODEL_TABLE,
        recipe: { steps: [{ from: RAW.id }, { derive: { doubled: 'amount * 2' } }], refresh: 'manual' },
        fields: [...MODEL_TABLE.fields, { id: 'fm_doubled', key: 'doubled', type: 'number' }],
    };
    // Saving the data model gives the live table the new column, empty, before the refresh fills it.
    await wh.transaction(wh.app, (run) => run('ALTER TABLE "contacts" ADD COLUMN "doubled" numeric'));
    const answer = await runRefreshJob(job(), wh.ctx(), deps(added));
    assert.equal(answer.status, 'done', JSON.stringify(answer));
    assert.equal(answer.errorCode ?? null, null);
    assert.equal(await count(), 120);
    // The new shape is the baseline now: a later change of the rows alone is compared with it.
    const filtered = { ...added, recipe: { ...added.recipe, steps: [...added.recipe.steps, CHANGED.recipe.steps[1]] } };
    const held = await runRefreshJob(job(), wh.ctx(), deps(filtered));
    assert.equal(held.errorCode, 'check_held', JSON.stringify(held));
});

test('the hash of a recipe moves with the recipe and the fields, and a difference above the threshold is a difference', () => {
    assert.notEqual(recipeHashOf(MODEL_TABLE), recipeHashOf(CHANGED));
    assert.equal(recipeHashOf(MODEL_TABLE), recipeHashOf({ ...MODEL_TABLE, name: 'Another name' }));
    assert.equal(aboveThreshold({ rowsLive: 1, rowsNext: 1, groups: 120, shifted: 2, grouped: true }, 0), true);
    assert.equal(aboveThreshold({ rowsLive: 1, rowsNext: 1, groups: 120, shifted: 2, grouped: true }, 5), false);
    assert.equal(aboveThreshold({ rowsLive: 1, rowsNext: 1, groups: 120, shifted: 0, grouped: true }, 0), false);
});

test('the owner\'s published change is not held: the refresh it starts swaps the new rows in under block', async () => {
    await liveWith120('block');
    const answer = await runRefreshJob(job('published'), wh.ctx(), deps(CHANGED));
    assert.equal(answer.status, 'done', JSON.stringify(answer));
    assert.equal(answer.errorCode ?? null, null);
    assert.equal(await count(), 118);
});

test('the summary before publishing counts rows changed, new and gone between the draft and the live table, counts only', async () => {
    await liveWith120('block');
    const { compileRecipe } = require('../../core/dataEngine/queryCompilerRecipe.mts');
    const { rowIdKeyOf } = require('../warehouse/rawRows.mts');
    const draft = (table) => compileRecipe(modelOf(table), table, { access: () => ({ where: '1=1', params: [] }), rowIdKey: rowIdKeyOf(table) });
    const dropped = await wh.transaction(wh.app, (run) => publishCounts(run, 'contacts', draft(CHANGED), { liveDef: MODEL_TABLE, draftDef: CHANGED }));
    assert.deepEqual(dropped, { rowsLive: 120, rowsNext: 118, changed: 0, added: 0, removed: 2, byGroup: true });
    const first = await wh.transaction(wh.app, (run) => publishCounts(run, null, draft(MODEL_TABLE), { liveDef: MODEL_TABLE, draftDef: MODEL_TABLE }));
    assert.deepEqual(first, { rowsLive: 0, rowsNext: 120, changed: 0, added: 120, removed: 0, byGroup: false }, 'a table never filled: every row is new');
});

test('rows changed, new and gone per group: a group only on one side, a group that grew, a group whose sums moved', () => {
    const g = (n, s) => ({ g: '', n, sums: [s] });
    const live = new Map([['a', g(1, 10)], ['b', g(2, 5)], ['c', g(1, 1)]]);
    const next = new Map([['a', g(1, 11)], ['b', g(3, 5)], ['d', g(4, 0)]]);
    assert.deepEqual(publishCountsOf(live, next), { changed: 1, added: 5, removed: 1 });
});
