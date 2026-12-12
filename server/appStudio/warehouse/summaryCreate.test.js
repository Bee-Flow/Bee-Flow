'use strict';

/**
 * Applying a summary proposal (speedChange.mts → summaryCreate.mts): a new model table through the
 * model save, marked as a summary, valid, readable by the owner alone, refreshed after the table it
 * reads, its first refresh queued; the decision pinned with the table it made. A dismissed proposal
 * is recorded and makes nothing; a summary over a link is refused.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/summaryCreate.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { validateDataModel } = require('../dataModel');
const { lockNewModelAccess, modelAccessRefusal } = require('./modelAccess.mts');
const { changeSpeed } = require('./speedChange.mts');
const { summaryTableFor, summaryWordsFor } = require('./summaryCreate.mts');
const { queueFollowers } = require('./refreshFollowers.mts');
const { summarySpecOf } = require('../../core/dataEngine/measures/summaryTables.mts');
const { planRecipe } = require('../../core/dataEngine/queryCompilerRecipe.mts');

const RAW = { id: 'tbl_raw001', key: 'sales_raw', name: 'Sales (raw)', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [
        { id: 'fld_raw1x', key: 'region', name: 'Region', type: 'text' },
        { id: 'fld_raw2x', key: 'sold_on', name: 'Sold on', type: 'date' },
        { id: 'fld_raw3x', key: 'amount', name: 'Amount', type: 'number' },
        { id: 'fld_raw4x', key: 'status', name: 'Status', type: 'text' },
    ] };
const SALES = { id: 'tbl_sal001', key: 'sales', name: 'Sales', layer: 'model',
    access: { default: 'role', roles: {}, rowFilters: {} },
    recipe: { steps: [{ from: 'tbl_raw001' }], refresh: 'after_upstream' },
    fields: [
        { id: 'fld_sal1x', key: 'region', name: 'Region', type: 'text', indexed: true },
        { id: 'fld_sal2x', key: 'sold_on', name: 'Sold on', type: 'date' },
        { id: 'fld_sal3x', key: 'amount', name: 'Amount', type: 'number' },
        { id: 'fld_sal4x', key: 'status', name: 'Status', type: 'text' },
    ] };
const MEASURES = [
    { id: 'msr_tot1', key: 'total', table: 'sales', agg: { fn: 'sum', field: 'amount' }, dateField: 'sold_on' },
    { id: 'msr_tot2', key: 'average', table: 'sales', agg: { fn: 'avg', field: 'amount' } },
    { id: 'msr_tot3', key: 'n', table: 'sales', agg: { fn: 'count' } },
];
const APP = { id: 'app-sum', userId: 'owner-1', organizationId: 'org-1' };
const DEF = { by: ['region'], date: { field: 'sold_on', level: 'month' } };

function harness() {
    const world = { model: { modelVersion: 2, tables: [RAW, SALES], measures: MEASURES, connectors: [] }, queued: [], audits: [], decisions: [] };
    const model = {
        getModel: async () => world.model,
        saveModel: async (_app, next) => {
            const locked = lockNewModelAccess(world.model, next);
            const refusal = modelAccessRefusal(world.model, locked, null);
            if (refusal) return { ok: false, errors: [refusal.message] };
            const { errors } = validateDataModel(locked);
            if (errors.length) return { ok: false, errors };
            world.model = locked;
            return { ok: true };
        },
        availability: async () => ({ ok: true, tier: 'managed', consent: null }),
        appEngine: async () => 'pg', serverEngine: () => 'pg',
        queue: { enqueue: async (j) => { world.queued.push(j); return { jobId: `job-${world.queued.length}`, existing: false }; }, listRuns: async () => [] },
        rowCounts: async () => ({}), read: async () => [], dropHeld: async () => true,
        audit: async (event, _target, userId, details) => { world.audits.push({ event, userId, details }); },
    };
    const proposal = { appId: APP.id, orgId: 'org-1', tableId: SALES.id, shapeHash: 'shape-1', decision: 'proposed', reason: 'summary',
        detail: { asked: 40, slow: 30, p50Ms: 3200, rows: 5_000_000, summary: DEF, estRows: 120, estMs: 50, refreshSeconds: 3 },
        index: null, decidedBy: 'product', p50Before: 3200, p50After: null, builtAt: null, decidedAt: null };
    world.decisions.push(proposal);
    const speed = { store: {
        decisionsOf: async (_appId, tableId) => world.decisions.filter((d) => !tableId || d.tableId === tableId),
        putDecision: async (d) => { world.decisions = [...world.decisions.filter((x) => x.shapeHash !== d.shapeHash), d]; },
    } };
    return { world, deps: { model, speed } };
}

test('applying a summary proposal makes a valid summary table that refreshes after its source', async () => {
    const { world, deps } = harness();
    await changeSpeed(APP, SALES.id, { action: 'pin', shape: 'shape-1' }, 'owner-1', deps);

    const made = world.model.tables.find((t) => t.recipe?.summary === true);
    assert.ok(made, 'a summary table was saved');
    assert.equal(made.layer, 'model');
    assert.equal(made.recipe.refresh, 'after_upstream');
    assert.deepEqual(made.recipe.steps[0], { from: SALES.id });
    assert.deepEqual(validateDataModel(world.model).errors, []);
    assert.deepEqual(planRecipe(world.model, made).errors, []);
    assert.deepEqual(made.access, { default: 'role', roles: {}, rowFilters: {} }, 'readable by the owner alone, like every new model table');
    assert.equal(made.fields.find((f) => f.key === 'region').indexed, undefined, 'a split keeps its field, not its index');
    assert.deepEqual(made.fields.map((f) => f.key), ['region', 'sold_on_month', 'rows', 'sum_amount', 'count_amount']);

    const spec = summarySpecOf(world.model, made);
    assert.deepEqual([spec.base.id, spec.dims, spec.date], [SALES.id, ['region'], { field: 'sold_on', col: 'sold_on_month', level: 'month' }]);

    assert.deepEqual(world.queued.map((j) => [j.tableId, j.trigger]), [[made.id, 'created']]);
    assert.deepEqual(world.audits.map((a) => a.event), ['studio_wh_model_created', 'studio_wh_model_speed']);
    const d = world.decisions.find((x) => x.shapeHash === 'shape-1');
    assert.deepEqual([d.decision, d.decidedBy, d.detail.madeTable], ['pinned', 'person', made.id]);

    // A refresh of its source queues it.
    const follow = [];
    await queueFollowers(APP, world.model, SALES.id, async (j) => { follow.push(j); return { jobId: 'x', existing: false }; });
    assert.deepEqual(follow.map((j) => [j.tableId, j.trigger]), [[made.id, 'upstream']]);
});

test('a dismissed summary proposal is recorded and makes nothing', async () => {
    const { world, deps } = harness();
    await changeSpeed(APP, SALES.id, { action: 'dismiss', shape: 'shape-1' }, 'owner-1', deps);
    assert.equal(world.model.tables.length, 2);
    assert.equal(world.decisions.find((x) => x.shapeHash === 'shape-1').decision, 'dismissed');
    await assert.rejects(changeSpeed(APP, SALES.id, { action: 'pin', shape: 'shape-1' }, 'owner-1', deps), (e) => e.status === 404);
});

test('a summary over a link, a missing field, a date that is none or a picture in time is refused', () => {
    const linked = { modelVersion: 2, tables: [RAW, { ...SALES, fields: [...SALES.fields, { id: 'fld_sal5x', key: 'owner', name: 'Owner', type: 'relation', relation: { table: RAW.id } }] }], measures: MEASURES };
    assert.throws(() => summaryTableFor(linked, SALES.id, { by: ['owner'], date: null }), (e) => e.status === 422);
    assert.throws(() => summaryTableFor(linked, SALES.id, { by: ['gone'], date: null }), (e) => e.status === 422);
    assert.throws(() => summaryTableFor(linked, SALES.id, { by: [], date: { field: 'region', level: 'month' } }), (e) => e.status === 422);
    assert.throws(() => summaryTableFor(linked, RAW.id, DEF), (e) => e.status === 404);
    const picture = { ...linked, tables: [RAW, { ...SALES, recipe: { steps: [{ from: RAW.id }, { picture: { every: 'month' } }], refresh: 'after_upstream' } }] };
    assert.throws(() => summaryTableFor(picture, SALES.id, DEF), (e) => e.status === 422 && /picture in time/.test(e.message));
});

test('the name of a summary table is written in the language of the person who applies it', async () => {
    const model = { modelVersion: 2, tables: [RAW, SALES], measures: MEASURES };
    const strings = { 'studio_speed.summary_total': 'totaal', 'studio_speed.level.month': 'maand' };
    const words = await summaryWordsFor('nl', async (_l, key) => strings[key] ?? key.split('.').pop());
    assert.equal(summaryTableFor(model, SALES.id, DEF, words).name, 'Sales · maand × Region');
    assert.equal(summaryTableFor(model, SALES.id, { by: [], date: null }, words).name, 'Sales · totaal');
    assert.equal(summaryTableFor(model, SALES.id, DEF).name, 'Sales · month × Region');
    const nl = require('../../i18n/defaults/nl/studio_speed.json').translations;
    assert.equal(nl['studio_speed.summary_total'], 'totaal');
    assert.equal(nl['studio_speed.level.month'], 'maand');
});
