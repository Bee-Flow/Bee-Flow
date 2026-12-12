/**
 * The change route through the real check of a data model save (./modelGate.mts installed as the
 * store's gate) on PGlite, under `block` and `warn`: a stop, a type change that becomes required, a
 * unique copy, each started, switched, published and finished. Between the switch and the finish a
 * run of the rules over the whole table leaves the route's rule out, so what the new live version
 * wrote into the new field stays.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/fieldChangeRoute.gate.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const route = require('./fieldChangeRoute.mts');
const { checkModelSave } = require('./modelGate.mts');
const { setModelSaveGate } = require('../../stores/studioAppData/modelSaveGate');
const backfill = require('../derive/deriveBackfill.mts');
const changes = require('../../stores/studioAppData/fieldChangeStore.mts');
const { fieldChangeWorld } = require('./fieldChangeRoute.testkit');

const OWNER = 'owner-fg';
const tableOf = (n, key) => ({ id: `tbl_fg0000${n}`, key, name: key, fields: [
    { id: `fld_fg${n}code`, key: 'code', name: 'Code', type: 'text' },
    { id: `fld_fg${n}amount`, key: 'amount', name: 'Amount', type: 'text' },
] });
const BLOCK = tableOf(1, 'orders_b');
const WARN = tableOf(2, 'orders_w');
const fieldIdOf = (t, key) => t.fields.find((field) => field.key === key).id;
const list = (t) => ({ id: `list_${t.key}`, type: 'table', props: { data: { kind: 'records', tableId: t.id, sort: [{ field: 'amount' }] }, columns: [{ field: 'code' }, { field: 'amount' }] } });
const LIVE = { screens: [{ id: 's1', sections: [{ id: 'x', children: [list(BLOCK), list(WARN)] }] }] };
const seed = (t) => `INSERT INTO ${t.key} (id, code, amount) SELECT 'r' || lpad(g::text, 6, '0'), 'C' || g, g::text FROM generate_series(1, 50) g`;

const w = fieldChangeWorld({ appId: 'fg1', owner: OWNER, tables: [BLOCK, WARN], live: LIVE });
const { app: APP, st, deps, kit } = w;
const gate = { policy: 'block', reasons: [] };
let version = 1;

before(async () => {
    await w.init(seed(BLOCK), seed(WARN));
    setModelSaveGate((input) => checkModelSave(input, {
        getApp: async () => ({ id: APP.id, userId: OWNER, organizationId: null, isPublished: st.live.isPublished, publishedDefinition: st.live.publishedDefinition }),
        appState: async () => ({ policy: gate.policy, baselineAt: '2026-01-01T00:00:00Z', preexisting: false }),
        orgMinimum: async () => null,
        listRemovedNames: async () => gate.reasons,
        recordRemovedNames: async (_app, names) => { gate.reasons.push(...names); return names.length; },
        secondAcks: async () => [],
        audit: async () => {},
        switchedRoutes: (appId) => changes.switchedChanges(kit.client, appId),
    }));
});
after(async () => { setModelSaveGate(null); await w.close(); });

const start = async (t, key, change) => {
    const out = await route.startFieldChange(APP, { tableId: t.id, fieldId: fieldIdOf(t, key), change, actorId: OWNER }, deps);
    await out.finished;
    return out.change.id;
};
const valuesOf = (t, ids) => kit.inSchema(APP.id, `SELECT id, amount_new FROM ${t.key} WHERE id = ANY($1) ORDER BY id`, [ids]);

for (const [policy, T] of [['block', BLOCK], ['warn', WARN]]) {
    test(`under ${policy}: the route starts, stops, switches and finishes through the check, required and unique included`, async () => {
        gate.policy = policy;
        // A stop before the switch: the new field leaves the model with its reason.
        const stopped = await route.cancelFieldChange(APP, await start(T, 'amount', { type: 'number' }), OWNER, deps);
        assert.equal(stopped.change.step, 'cancelled');
        assert.deepEqual((await w.tableNow(T.key)).fields.map((f) => f.key), ['code', 'amount']);

        const amount = await start(T, 'amount', { type: 'number', required: true });
        const code = await start(T, 'code', { unique: true });
        await route.switchFieldChange(APP, amount, OWNER, deps);
        // Until the publication the old version is live: its writes of the old field still fill the new one.
        await w.write(T.key, { amount: '55' }, 'r000002');
        assert.deepEqual((await valuesOf(T, ['r000002'])).map((r) => Number(r.amount_new)), [55]);
        w.publish(++version);

        // The new live version writes only the new field.
        await w.write(T.key, { amount_new: 999 }, 'r000001');
        const made = await w.write(T.key, { code: 'NEW', amount_new: 777 });
        const written = await valuesOf(T, ['r000001', made.id]);
        assert.deepEqual(written.map((r) => Number(r.amount_new)), [999, 777]);
        // A run of the rules over the whole table (the stale pass, "run the rules", another route's fill job).
        const run = await backfill.startBackfill({ app: APP, model: (await w.meta()).model, table: await w.tableNow(T.key) }, w.backfillDeps);
        await run.finished;
        assert.deepEqual((await valuesOf(T, ['r000001', made.id])).map((r) => Number(r.amount_new)), [999, 777], 'the switched route\'s rule is left out');

        await route.switchFieldChange(APP, code, OWNER, deps);
        w.publish(++version);
        assert.equal((await route.finishFieldChange(APP, amount, OWNER, deps)).change.step, 'done');
        assert.equal((await route.finishFieldChange(APP, code, OWNER, deps)).change.step, 'done');
        const fields = (await w.tableNow(T.key)).fields;
        assert.deepEqual(fields.map((f) => [f.key, f.type, !!f.required, !!f.unique]), [['amount_new', 'number', true, false], ['code_new', 'text', false, true]]);
    });
}

test('the same rules given in place, outside a finish, are still refused under block', async () => {
    gate.policy = 'block';
    const { model, modelVersion } = await w.meta();
    const next = { ...model, tables: model.tables.map((t) => (t.id !== BLOCK.id ? t : { ...t, fields: t.fields.map((f) => (f.key === 'code_new' ? { ...f, unique: false, required: true } : f)) })) };
    await assert.rejects(kit.save(APP.id, OWNER, next, { expectedVersion: modelVersion, goLive: { acks: [], reasons: [] } }), { code: 'golive.blocked' });
});
