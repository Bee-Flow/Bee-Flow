'use strict';

/**
 * A saved dataset that is a measure query: refused unless it compiles, read with the binding's
 * parameter values, and saved by app_upsert_dataset with a preview of the owner's numbers.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { measureModel, openMeasureWorld, OWNER } = require('../testUtils/measureWorld.testkit');
const { isMeasureDescriptor, measureDescriptorErrors, measureDatasetQuery } = require('./measureDataset.mts');
const { applyUpsertMeasureDataset } = require('./builderTools/measureDatasetTool.mts');

test('a measure descriptor is saved only when it compiles; the reason is the compiler\'s sentence', () => {
    const model = measureModel();
    assert.equal(isMeasureDescriptor({ kind: 'measures', measures: ['revenue'] }), true);
    assert.equal(isMeasureDescriptor({ aggregates: [] }), false);
    assert.deepEqual(measureDescriptorErrors(model, { kind: 'measures', measures: ['forecast'], by: [{ date: 'ordered_on', level: 'month' }], params: { growth: 0.2 } }), []);
    assert.match(measureDescriptorErrors(model, { kind: 'measures', measures: ['nope'] })[0], /unknown measure: nope/);
    assert.match(measureDescriptorErrors(model, { kind: 'measures', measures: ['revenue'], tableId: 'orders' })[0], /does not read tableId/);
});

test('a read takes the binding\'s parameter values over the descriptor\'s own', () => {
    const d = { kind: 'measures', measures: ['forecast'], params: { growth: 0.1 }, limit: 5 };
    assert.deepEqual(measureDatasetQuery(d), { kind: 'measures', measures: ['forecast'], params: { growth: 0.1 }, limit: 5 });
    assert.deepEqual(measureDatasetQuery(d, { growth: 0.5 }).params, { growth: 0.5 });
    assert.deepEqual(measureDatasetQuery(d, {}).params, { growth: 0.1 });
    const declared = { kind: 'measures', measures: ['forecast'], params: [{ name: 'growth', default: 0.2 }, { name: 'other' }] };
    assert.deepEqual(measureDatasetQuery(declared).params, { growth: 0.2 });
    assert.deepEqual(measureDatasetQuery(declared, { growth: 0.3 }).params, { growth: 0.3 });
});

test('app_upsert_dataset with a measure query: saved on its fact table, previewed as the owner; a bad one saves nothing', async () => {
    const world = await openMeasureWorld();
    try {
        const saved = [];
        const deps = {
            create: async (appId, ownerId, fields) => { saved.push(fields); return { id: 'ds-1', name: fields.name }; },
            update: async () => null,
            read: async (ctx, query) => { assert.equal(ctx.role, 'owner'); return { rows: (await world.run(query, OWNER)).rows, truncated: false }; },
        };
        const draft = { appId: 'app-1', userId: 'u1', dataModel: world.model, datasetIds: [] };
        const descriptor = { kind: 'measures', measures: ['margin'], by: [{ date: 'ordered_on', level: 'month' }] };
        const out = await applyUpsertMeasureDataset(draft, { name: 'Margin per month', descriptor }, deps);
        assert.deepEqual([out.datasetId, out.tableId, out.rowCount], ['ds-1', 'tbl_ord001', 2]);
        assert.deepEqual(out.preview[0], { ordered_on_month: '2026-01', margin: 0.6 });
        assert.deepEqual(saved[0], { name: 'Margin per month', tableId: 'tbl_ord001', descriptor });
        // Its query rides along, so the data block names the measure it reads.
        assert.deepEqual(draft.datasetIds, [{ id: 'ds-1', name: 'Margin per month', measureRead: { measures: ['margin'], by: [{ date: 'ordered_on', level: 'month' }] } }]);
        const bad = await applyUpsertMeasureDataset(draft, { name: 'Bad', descriptor: { kind: 'measures', measures: ['revenue'], by: [{ path: 'customer.nope' }] } }, deps);
        assert.match(bad.error, /does not read: unknown field: nope/);
        assert.equal(saved.length, 1);
        assert.match((await applyUpsertMeasureDataset(draft, { datasetId: 'gone', descriptor }, deps)).error, /Unknown datasetId/);
    } finally { await world.close(); }
});

test('app_upsert_measure_dataset saves its query as the measures descriptor; without a query it saves nothing', async () => {
    const { applySaveMeasureDataset } = require('./builderTools/measureDatasetTool.mts');
    const saved = [];
    const deps = {
        create: async (appId, ownerId, fields) => { saved.push(fields); return { id: 'ds-2', name: fields.name }; },
        update: async () => null,
        read: async () => ({ rows: [{ margin: 0.6 }], truncated: false }),
    };
    const draft = { appId: 'app-1', userId: 'u1', dataModel: measureModel(), datasetIds: [] };
    const query = { kind: 'ignored', measures: ['forecast'], params: { growth: 0.2 } };
    const out = await applySaveMeasureDataset(draft, { name: 'Forecast', query }, deps);
    assert.deepEqual([out.datasetId, out.kind, out.params], ['ds-2', 'measures', ['growth']]);
    assert.deepEqual(saved[0].descriptor, { kind: 'measures', measures: ['forecast'], params: { growth: 0.2 } });
    assert.equal('query' in saved[0], false);
    assert.match((await applySaveMeasureDataset(draft, { name: 'No query' }, deps)).error, /query is required/);
    assert.equal(saved.length, 1);
});
