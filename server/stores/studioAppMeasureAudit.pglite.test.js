'use strict';

/**
 * Measures through the real store on Postgres (PGlite behind db.js): the builder's
 * app_upsert_measure saves a first and a further measure the store accepts, and every save that
 * adds, changes or removes a measure leaves its line in the access audit, whichever path it came
 * by (the builder, or a model save as the schema route, a template or an import does it), with the
 * measure's key and id and never a value.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioAppMeasureAudit.pglite.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { usePglitePool } = require('../testUtils/pglitePool');

const { close } = usePglitePool();
const OWNER = 'u-measure-owner';
const ORG = 'org-measures';

let ctx;
before(async () => {
    // The user schema (access_audit_log) first: its init must not run inside a later transaction.
    await require('./userStore').initDB();
    const apps = require('./studioAppStore');
    const data = require('./studioAppDataStore');
    await apps.initDB();
    await data.initDB();
    ctx = { apps, data, builder: require('../appStudio/builderTools'), loadDraft: require('../appStudio/mcpBuilder').loadDraft, db: require('../db') };
}, { timeout: 120_000 });
after(close);

const ORDERS = { key: 'orders', name: 'Orders', fields: [{ key: 'amount', name: 'Amount', type: 'number' }, { key: 'status', name: 'Status', type: 'text' }] };

async function auditOf(appId) {
    const rows = await ctx.db.getAll('SELECT action, new_values, organization_id FROM access_audit_log WHERE target_id = $1 ORDER BY created_at, id', [appId]);
    return rows.map((r) => ({ action: r.action, details: typeof r.new_values === 'string' ? JSON.parse(r.new_values) : r.new_values, org: r.organization_id }));
}

async function call(draft, name, args) {
    const result = await ctx.builder.applyToolCall(name, args, draft);
    assert.ok(!result.error, `${name}: ${JSON.stringify(result)}`);
    return result;
}

test('the builder saves a first and a further measure the store accepts; each save is audited without values', async () => {
    const { emptyDefinition } = require('../appStudio/componentSpecs');
    const app = await ctx.apps.createStudioApp({ userId: OWNER, organizationId: ORG, name: 'Numbers', definition: emptyDefinition('Numbers') });
    const loaded = await ctx.loadDraft(app.id, OWNER);
    const draft = loaded.draftWrap;
    await call(draft, 'app_upsert_table', ORDERS);

    const first = await call(draft, 'app_upsert_measure', { measure: { name: 'Revenue', table: 'orders', agg: { fn: 'sum', field: 'amount' }, where: [{ field: 'status', op: 'eq', value: 'paid' }] } });
    const second = await call(draft, 'app_upsert_measure', { measure: { key: 'order_count', table: 'orders', agg: { fn: 'count' } } });
    const stored = (await ctx.data.getDataModel(app.id, OWNER)).model;
    assert.equal(stored.modelVersion, 2);
    assert.deepEqual(stored.measures.map((m) => [m.id, m.key]), [[first.measure.id, 'revenue'], [second.measure.id, 'order_count']]);
    assert.match(first.measure.id, /^msr_[0-9a-f]{6}$/);

    // A model save as the schema route makes it: one measure changed, one removed.
    const meta = await ctx.data.getDataModel(app.id, OWNER);
    const changed = { ...meta.model, measures: [{ ...meta.model.measures[0], agg: { fn: 'avg', field: 'amount' } }] };
    assert.ok((await ctx.data.saveDataModel(app.id, OWNER, changed, { expectedVersion: meta.modelVersion })).ok);

    const lines = await auditOf(app.id);
    // Lines of one save can share a moment, so their order within it is not pinned.
    assert.deepEqual(lines.map((l) => `${l.action} ${l.details.measure}`).sort(), [
        'studio_app_measure_added order_count',
        'studio_app_measure_added revenue',
        'studio_app_measure_changed revenue',
        'studio_app_measure_removed order_count',
    ]);
    assert.equal(lines[0].details.measure, 'revenue');
    assert.deepEqual(lines[0].details, { measure: 'revenue', measureId: first.measure.id }, 'the key and the id, never the rule or its value');
    assert.ok(lines.every((l) => l.org === ORG));
});

test('the lines of a save: added, changed and removed by id; an unchanged measure leaves none', async () => {
    const { measureAuditLines } = await import('./studioAppMeasureAudit.mts');
    const a = { id: 'msr_aaaa01', key: 'a', table: 'orders', agg: { fn: 'count' } };
    const b = { id: 'msr_aaaa02', key: 'b', table: 'orders', agg: { fn: 'count' } };
    assert.deepEqual(measureAuditLines({ measures: [a, b] }, { measures: [a, { ...b, name: 'B' }, { ...a, id: 'msr_aaaa03', key: 'c' }] }).map((l) => [l.action, l.measure]),
        [['studio_app_measure_changed', 'b'], ['studio_app_measure_added', 'c']]);
    assert.deepEqual(measureAuditLines({ measures: [a] }, { tables: [] }), [{ action: 'studio_app_measure_removed', measure: 'a', measureId: 'msr_aaaa01' }]);
    assert.deepEqual(measureAuditLines(null, { tables: [] }), []);
});
