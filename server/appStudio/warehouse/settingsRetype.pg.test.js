'use strict';

/**
 * Changing the type of a source's column in its Settings form (wizard.mts wizardSettings) changes
 * the column in the raw table, not only the model, on the real data model save on PGlite with rows:
 *
 *   - text to number converts the values that read as a number and empties the others, and the
 *     answer counts those (`retyped`), so the screen can say which happened;
 *   - number back to text keeps every value, as text.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/settingsRetype.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { pgliteModelGuard } = require('../../testUtils/pgliteModelGuard');
const { wizardSettings } = require('./wizard.mts');
const { toolWorld, pglitePersist } = require('./warehouseTools.testkit.js');

const OWNER = 'owner-rt';
const app = { id: 'rt1', userId: OWNER, organizationId: null };
const TABLE = {
    id: 'tbl_rt001', key: 'payments_raw', name: 'Payments', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} },
    fields: [{ id: 'fld_rtkey', key: 'ext_id', name: 'Key', type: 'text' }, { id: 'fld_rtamt', key: 'amount', name: 'Amount', type: 'text' }],
};
const SOURCE = { id: 'conn_rt001', name: 'Payments', kind: 'rest', url: 'https://api.example.test/payments', load: { target: TABLE.id, strategy: 'full', key: ['ext_id'] } };

const kit = pgliteModelGuard();
const world = toolWorld();
world.deps.persist = pglitePersist(kit, app.id, OWNER);

async function saved() {
    const { rows } = await kit.query('SELECT model, model_version FROM studio_app_data_meta WHERE app_id = $1', [app.id]);
    return { model: rows[0].model, version: rows[0].model_version };
}
const deps = { tools: world.deps, getSaved: saved, aiValues: { optedInIds: async () => new Set(), setOptIn: async () => {} }, live: async () => ({ published: false, model: null }) };
const columnType = async () => (await kit.query(`SELECT data_type FROM information_schema.columns WHERE table_schema = 'app_${app.id}' AND table_name = 'payments_raw' AND column_name = 'amount'`)).rows[0].data_type;
const amounts = async () => (await kit.inSchema(app.id, 'SELECT ext_id, amount FROM payments_raw ORDER BY ext_id')).map((r) => [r.ext_id, r.amount === null ? null : String(r.amount)]);

before(async () => {
    await kit.init();
    await kit.app(app.id, OWNER, { modelVersion: 2, tables: [TABLE], connectors: [SOURCE] });
    await kit.inSchema(app.id, `INSERT INTO payments_raw (id, ext_id, amount, _bf_key, _bf_hash, _bf_run) VALUES ('r1', 'k1', '12.5', 'k1', 'h1', 1), ('r2', 'k2', '6588,83', 'k2', 'h2', 1)`);
});
after(() => kit.close());

test('text to number converts the column for real: a value that reads as a number stays, the others are emptied and counted', async () => {
    assert.equal(await columnType(), 'text');
    const out = await wizardSettings(app, SOURCE.id, { fields: [{ key: 'amount', type: 'number' }] }, deps);
    assert.equal(out.saved, true, JSON.stringify(out));
    assert.equal(await columnType(), 'numeric');
    assert.deepEqual(await amounts(), [['k1', '12.5'], ['k2', null]]);
    assert.deepEqual(out.retyped.map((r) => [r.field, r.from, r.to, r.cleared]), [['amount', 'text', 'number', 1]]);
});

test('number back to text keeps every value, as text', async () => {
    const out = await wizardSettings(app, SOURCE.id, { fields: [{ key: 'amount', type: 'text' }] }, deps);
    assert.equal(out.saved, true, JSON.stringify(out));
    assert.equal(await columnType(), 'text');
    assert.deepEqual(await amounts(), [['k1', '12.5'], ['k2', null]]);
    assert.deepEqual(out.retyped.map((r) => [r.field, r.cleared]), [['amount', 0]]);
});

test('a change without a new type converts nothing', async () => {
    const out = await wizardSettings(app, SOURCE.id, { name: 'Payments (bank)' }, deps);
    assert.equal(out.saved, true, JSON.stringify(out));
    assert.equal(out.retyped, undefined);
});
