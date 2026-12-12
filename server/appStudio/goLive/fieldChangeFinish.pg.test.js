/**
 * The last step of a safe field change, end to end on a real Postgres (PGlite): after the switch is
 * published, "Finish" waits for the watch of that publication; once the watch's time is over and
 * its job has closed it green, the finish succeeds. The watch is the real one: started as a
 * publication starts it, for as long as STUDIO_APP_WATCH_HOURS says (here 0.5: thirty minutes, the
 * way a test stack shortens it), stored in studio_app_golive_watch and closed by the job's pass;
 * the route reads the hours the way the server does (defaultRouteDeps). The clock of the pass is
 * moved past the end instead of waiting for it.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/fieldChangeFinish.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.STUDIO_APP_WATCH_HOURS = '0.5';

const route = require('./fieldChangeRoute.mts');
const { defaultRouteDeps } = require('./fieldChangeDeps.mts');
const { startGoLiveWatch, watchLimits, watchPass } = require('./watch.mts');
const { makeGoLiveWatchStore } = require('../../stores/studioApp/goLiveWatch.mts');
const { GOLIVE_DDL } = require('../../stores/studioApp/goLiveSchema.mts');
const points = require('../../stores/studioAppData/restorePointStore.mts');
const { fieldChangeWorld } = require('./fieldChangeRoute.testkit');

const OWNER = 'owner-ff';
const ORDERS = { id: 'tbl_ff00001', key: 'orders', name: 'Orders', fields: [
    { id: 'fld_ff00001', key: 'code', name: 'Code', type: 'text' },
    { id: 'fld_ff00002', key: 'amount', name: 'Amount', type: 'text' },
] };
const LIVE = { screens: [{ id: 's1', sections: [{ id: 'x', children: [{ id: 'list', type: 'table', props: {
    data: { kind: 'records', tableId: ORDERS.id }, columns: [{ field: 'code' }, { field: 'amount' }],
} }] }] }] };

const w = fieldChangeWorld({ appId: 'ff1', owner: OWNER, tables: [ORDERS], live: LIVE });
const { kit, app: APP, st, deps } = w;
const quiet = { warn() {} };
let store;

/** One pass of the watch job, at `nowMs`. */
const pass = (nowMs) => watchPass({ store: () => store, limits: watchLimits, signals: [], notify: async () => {}, now: () => nowMs, log: quiet });

before(async () => {
    await w.init(`INSERT INTO orders (id, code, amount) VALUES ('r1', 'C1', '12.5'), ('r2', 'C2', '7')`);
    // The columns of studio_apps the watch reads, the runs it compares, and its own table.
    await kit.pg.exec(`ALTER TABLE studio_apps ADD COLUMN is_published BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN published_version INT, ADD COLUMN published_definition JSONB`);
    await kit.pg.exec(`CREATE TABLE studio_app_action_runs (id SERIAL PRIMARY KEY, app_id TEXT NOT NULL, action_id TEXT NOT NULL, origin TEXT NOT NULL,
        draft BOOLEAN NOT NULL DEFAULT FALSE, dry_run BOOLEAN NOT NULL DEFAULT FALSE, definition_version INT, status TEXT NOT NULL,
        error_code TEXT, duration_ms INT, trigger_id TEXT, started_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await kit.pg.exec(GOLIVE_DDL);
    store = makeGoLiveWatchStore(kit.client);
    deps.latestWatch = (appId) => store.latestWatch(appId);
    // The hours as the server reads them, not a number the test hands in.
    deps.watchHours = defaultRouteDeps().watchHours;
});
after(w.close);

test('finishing a safe field change succeeds once the watch after the publication has passed', async () => {
    assert.equal(watchLimits().hours, 0.5, 'STUDIO_APP_WATCH_HOURS is read as hours, a fraction allowed');
    const started = await route.startFieldChange(APP, { tableId: ORDERS.id, fieldId: 'fld_ff00002', change: { type: 'number' }, actorId: OWNER }, deps);
    await started.finished;
    await route.switchFieldChange(APP, started.change.id, OWNER, deps);

    // The owner publishes the switched draft: the app goes live as version 2, and its watch starts.
    st.live = { isPublished: true, publishedDefinition: st.draft, publishedVersion: 2 };
    await kit.query('UPDATE studio_apps SET is_published = TRUE, published_version = 2, published_definition = $2::jsonb WHERE id = $1',
        [APP.id, JSON.stringify(st.draft)]);
    const watch = await startGoLiveWatch(APP.id, { version: 2, previousVersion: 1, previousLiveAt: null }, { store: () => store, limits: watchLimits, log: quiet });
    assert.ok(watch, 'a publication starts the watch');
    const endsAt = Date.parse(watch.endsAt);
    assert.equal(endsAt - Date.parse(watch.startedAt), 30 * 60_000, 'the watch lasts what STUDIO_APP_WATCH_HOURS says');

    // While the watch runs, the finish waits and says until when (its end plus at most one pass of its job).
    await assert.rejects(route.finishFieldChange(APP, started.change.id, OWNER, deps),
        (err) => err.code === 'change_watch_pending' && err.details.wait.until === new Date(endsAt + 5 * 60_000).toISOString());
    assert.deepEqual(await pass(Date.now()), { watching: 1 }, 'nothing got worse, and the time is not over');
    await assert.rejects(route.finishFieldChange(APP, started.change.id, OWNER, deps), { code: 'change_watch_pending' });

    // The time is over: the next pass closes the watch green, and the finish goes through.
    assert.deepEqual(await pass(endsAt + 1000), { green: 1 });
    const done = await route.finishFieldChange(APP, started.change.id, OWNER, deps);
    assert.equal(done.change.step, 'done');
    assert.deepEqual((await w.tableNow('orders')).fields.map((f) => f.key), ['code', 'amount_new']);
    const [row] = await kit.inSchema(APP.id, `SELECT amount_new FROM orders WHERE id = 'r1'`);
    assert.equal(Number(row.amount_new), 12.5);
    assert.ok(await points.pointOfField(kit.client, APP.id, ORDERS.id, 'fld_ff00002'), 'the old values are kept in a restore point');
});
