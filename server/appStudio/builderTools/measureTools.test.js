'use strict';

/**
 * The builder's measure tools: an upsert checked by the save's validator and saved canonical with
 * a rebase, a removal refused while something reads the measure, and the query answered as the
 * owner, at most 200 rows, and framed as app data. The save through the real store (and its audit
 * lines) is in stores/studioAppMeasureAudit.pglite.test.js.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { measureModel, openMeasureWorld, OWNER } = require('../../testUtils/measureWorld.testkit');
const { applyUpsertMeasure, applyRemoveMeasure, applyQueryMeasures, findMeasureRefs } = require('./measureTools.mts');
const { frameAppData } = require('../builderPrompt/appDataFrame.mts');
const { validateDataModel } = require('../dataModel');

function harness(model = measureModel(), def = { screens: [], actions: {} }) {
    const draft = { appId: 'app-1', userId: 'u1', orgId: 'org-1', def, dataModel: model, dataModelVersion: 3 };
    const calls = { saved: [], rebase: null };
    const deps = {
        persist: async (d, next, rebase) => { calls.saved.push(next); calls.rebase = rebase; d.dataModel = next; d.dataModelVersion = 4; return { ok: true }; },
        read: async () => { throw new Error('no read here'); },
    };
    return { draft, calls, deps };
}

test('an upsert adds a measure saved as the save stores it: canonical, with an id, valid; its rebase applies it again', async () => {
    const { draft, calls, deps } = harness();
    const out = await applyUpsertMeasure(draft, { measure: { name: 'Average order', table: 'orders', agg: { fn: 'avg', field: 'amount' } } }, deps);
    assert.match(out.measure.id, /^msr_[0-9a-f]{6}$/);
    assert.deepEqual([out.measure.key, out.measure.kind, out.modelVersion], ['average_order', 'base', 4]);
    assert.deepEqual(validateDataModel(calls.saved[0]).errors, []);
    const rebased = calls.rebase({ tables: measureModel().tables, measures: [] });
    assert.deepEqual(rebased.measures.map((m) => m.key), ['average_order']);
    assert.deepEqual(validateDataModel(rebased).errors, [], 'the rebased model is canonical too');
});

test('an upsert by key replaces the measure in place; one that does not fit is refused before any save', async () => {
    const { draft, calls, deps } = harness();
    const out = await applyUpsertMeasure(draft, { measure: { key: 'revenue', table: 'orders', agg: { fn: 'sum', field: 'cost' } } }, deps);
    assert.equal(out.replaced, true);
    const saved = calls.saved[0].measures.find((m) => m.key === 'revenue');
    assert.deepEqual([saved.id, saved.agg.field], ['msr_000001', 'cost']);
    const bad = await applyUpsertMeasure(draft, { measure: { key: 'x', table: 'orders', agg: { fn: 'sum', field: 'nope' } } }, deps);
    assert.match(bad.error, /does not fit/);
    assert.match(bad.errors.join('\n'), /"nope" in "nope" is no field/);
    assert.equal(calls.saved.length, 1);
});

test('an upsert takes the time switches of a measure, and refuses them without the calendar', async () => {
    const { draft, calls, deps } = harness({ ...measureModel(), calendar: { timeZone: 'Europe/Amsterdam', fiscalYearStartMonth: 1, firstYear: 2024, lastYear: 2027 } });
    const out = await applyUpsertMeasure(draft, { measure: { key: 'revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on', variants: ['lastYear', 'yearToDate'] } }, deps);
    assert.equal(out.replaced, true, JSON.stringify(out));
    assert.deepEqual(calls.saved[0].measures.find((m) => m.key === 'revenue').variants, ['lastYear', 'yearToDate']);
    assert.deepEqual(validateDataModel(calls.saved[0]).errors, []);
    const bare = harness();
    const refused = await applyUpsertMeasure(bare.draft, { measure: { key: 'revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, dateField: 'ordered_on', variants: ['lastYear'] } }, bare.deps);
    assert.match(refused.errors.join('\n'), /set the app's calendar first/);
    assert.equal(bare.calls.saved.length, 0);
});

test('a removal is refused while a calculation or a binding reads the measure, and saved with a rebase otherwise', async () => {
    const def = { screens: [{ id: 'scr_1', sections: [{ children: [{ id: 'n_stat', type: 'stat', props: { value: { kind: 'measures', measures: ['order_count'] } } }] }] }], actions: {} };
    const { draft, calls, deps } = harness(measureModel(), def);
    assert.match((await applyRemoveMeasure(draft, { measure: 'revenue' }, deps)).error, /measure margin, measure forecast/);
    assert.match((await applyRemoveMeasure(draft, { measure: 'order_count' }, deps)).error, /component n_stat/);
    assert.deepEqual(findMeasureRefs(measureModel(), def, 'staff_count'), []);
    const out = await applyRemoveMeasure(draft, { measure: 'msr_000012' }, deps);
    assert.equal(out.removed.key, 'staff_count');
    assert.ok(!calls.saved[0].measures.some((m) => m.key === 'staff_count'));
    assert.match((await applyRemoveMeasure(draft, { measure: 'gone' }, deps)).error, /Unknown measure/);
});

test('the query reads as the owner, at most 200 rows, and its answer goes to the model inside the app-data frame', async () => {
    const world = await openMeasureWorld();
    try {
        const { draft, deps } = harness(world.model);
        const limits = [];
        deps.read = async (ctx, query) => {
            assert.equal(ctx.role, 'owner');
            limits.push(query.limit);
            const { rows, compiled } = await world.run(query, OWNER);
            return { rows, columns: compiled.columns, omitted: [], truncated: false, cached: false, asOf: '2026-12-10T12:00:00.000Z' };
        };
        const out = await applyQueryMeasures(draft, { measures: ['revenue'], by: [{ path: 'customer.region' }] }, deps);
        assert.deepEqual(out.rows, [{ customer_region: 'north', revenue: 150 }, { customer_region: 'south', revenue: 230 }]);
        assert.match(frameAppData('app_query_measures', JSON.stringify(out)), /^<app-data source="app_query_measures">/);
        await applyQueryMeasures(draft, { measures: ['revenue'], limit: 10000 }, deps);
        assert.deepEqual(limits, [50, 200]);
        const refused = await applyQueryMeasures(draft, { measures: ['nope'] }, { ...deps, read: async (ctx, q) => world.run(q, OWNER) });
        assert.match(refused.error, /unknown measure: nope/);
        assert.equal(refused.code, 'unknown_measure');
        // A key guessed from a name is answered with the keys there are, each with its name.
        assert.match(refused._fixHint, /not its name\. The measures of this app: revenue "Revenue", cost_total/);
    } finally { await world.close(); }
});
