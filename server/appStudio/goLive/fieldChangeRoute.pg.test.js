/**
 * The change route of a field on a real Postgres (PGlite, the real per-app engine, the real model
 * save with its guard, the real derive rule and backfill job): a text field of 100,000 rows becomes
 * a required number while the live version keeps writing the old field, in the job's pages and
 * after it. A live write during a page the job had read keeps the switch waiting until the stale
 * pass ran. After the switch the draft reads the new field, every row holds the converted value,
 * and the finish keeps the old values in a restore point.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/fieldChangeRoute.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const route = require('./fieldChangeRoute.mts');
const { fieldRefsOf } = require('./fieldRefs.mts');
const points = require('../../stores/studioAppData/restorePointStore.mts');
const { fieldChangeWorld } = require('./fieldChangeRoute.testkit');
const { staleDerivePass } = require('../derive/deriveStalePass.mts');

const ROWS = 100_000;
const OWNER = 'owner-fc';
const ORDERS = { id: 'tbl_fc00001', key: 'orders', name: 'Orders', fields: [
    { id: 'fld_fc00001', key: 'code', name: 'Code', type: 'text' },
    { id: 'fld_fc00002', key: 'amount', name: 'Amount', type: 'text' },
] };
const LIVE = { screens: [{ id: 's1', sections: [{ id: 'x', children: [{ id: 'list', type: 'table', props: {
    data: { kind: 'records', tableId: ORDERS.id, sort: [{ field: 'amount' }] }, columns: [{ field: 'code' }, { field: 'amount' }],
} }] }] }] };

const counted = { pages: 0, liveWrites: 0, during: true };
/** A write of the live version: it knows only `amount`. */
const liveWrite = (values, recordId) => { counted.liveWrites += 1; return w.write('orders', values, recordId); };
/** The job's pages, with a write of the live version before each tenth, on a row of that page. */
const w = fieldChangeWorld({
    appId: 'fc1', owner: OWNER, tables: [ORDERS], live: LIVE,
    batch: (next) => async (owner, appId, statements) => {
        if (counted.during && counted.pages++ % 10 === 0) {
            const id = JSON.stringify(statements.map((s) => s.params)).match(/r\d{6}/)?.[0];
            if (id) await liveWrite({ amount: '1234.5' }, id);
        }
        return next(owner, appId, statements);
    },
});
const { kit, app: APP, st, deps } = w;
const tableNow = () => w.tableNow('orders');

before(() => w.init(`INSERT INTO orders (id, code, amount)
    SELECT 'r' || lpad(g::text, 6, '0'), 'C' || g, (g % 1000)::text || '.' || lpad((g % 100)::text, 2, '0') FROM generate_series(1, ${ROWS}) g`));
after(w.close);

test('a text field of 100,000 rows becomes a required number while the live version keeps writing', async () => {
    const change = { type: 'number', required: true };
    const proposal = await route.proposeFieldChange(APP, { tableId: ORDERS.id, fieldId: 'fld_fc00002', change }, deps);
    assert.deepEqual([proposal.counts.rows, proposal.counts.wontFit, proposal.liveReads, proposal.counts.places], [ROWS, 0, true, 1]); // one list reads it (its sort and a column)

    counted.pages = 0;
    const started = await route.startFieldChange(APP, { tableId: ORDERS.id, fieldId: 'fld_fc00002', change, actorId: OWNER }, deps);
    // PGlite is one session: the next calls wait for the job (the fake-port test covers a switch before it is done).
    await started.finished;
    await assert.rejects(route.startFieldChange(APP, { tableId: ORDERS.id, fieldId: 'fld_fc00002', change, actorId: OWNER }, deps), { code: 'change_in_progress' });
    assert.equal((await deps.job(APP, await tableNow())).status, 'done');
    assert.ok(counted.liveWrites >= 10, `the live version wrote during the job (${counted.liveWrites} writes)`);

    // After the job the live version still writes the old field; the rule fills the new one.
    const created = await liveWrite({ code: 'LATE', amount: '42.75' });
    await liveWrite({ amount: '0.5' }, 'r000002');

    // A live write during a page the job had read leaves the table marked: the switch waits for the stale pass.
    await assert.rejects(route.switchFieldChange(APP, started.change.id, OWNER, deps), { code: 'change_not_filled' });
    counted.during = false;
    const pass = await staleDerivePass({
        jobs: w.backfillDeps.jobs, getApp: async () => APP, getModel: async () => (await w.meta()).model,
        start: async (ctx) => { const s = await deps.startFill(ctx); await s.finished; return s; },
    });
    assert.equal(pass.started, 1);
    assert.deepEqual(await deps.pending(APP, await tableNow()), { rulesChanged: false, stale: false });

    const switched = await route.switchFieldChange(APP, started.change.id, OWNER, deps);
    assert.equal(switched.places, 2);
    assert.deepEqual(fieldRefsOf(st.draft, (await w.meta()).model).filter((r) => r.field === 'amount'), [], 'the draft no longer reads the old field');

    const [counts] = await kit.inSchema(APP.id, `SELECT COUNT(*)::int AS n,
        COUNT(*) FILTER (WHERE amount_new IS DISTINCT FROM amount::numeric)::int AS off FROM orders`);
    assert.deepEqual(counts, { n: ROWS + 1, off: 0 }, 'every row, also those the live version wrote, holds the converted value');
    const [late] = await kit.inSchema(APP.id, 'SELECT amount_new FROM orders WHERE id = $1', [created.id]);
    assert.equal(Number(late.amount_new), 42.75);

    // The new version goes live and reads the new field; the old one goes after a green watch.
    await assert.rejects(route.finishFieldChange(APP, started.change.id, OWNER, deps), { code: 'change_not_published' });
    w.publish(2);
    assert.ok(fieldRefsOf(st.live.publishedDefinition, (await w.meta()).model).some((r) => r.field === 'amount_new'), 'the new version reads the new field');
    const done = await route.finishFieldChange(APP, started.change.id, OWNER, deps);
    assert.equal(done.change.step, 'done');
    assert.deepEqual((await tableNow()).fields.map((f) => f.key), ['code', 'amount_new']);
    assert.deepEqual((await tableNow()).derive, []);
    assert.equal((await tableNow()).fields[1].required, true, 'the rules come with the finish');
    const point = await points.pointOfField(kit.client, APP.id, ORDERS.id, 'fld_fc00002');
    assert.ok(point, 'the old values are in a restore point');
});
