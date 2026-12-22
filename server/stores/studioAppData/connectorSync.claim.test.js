'use strict';

/**
 * The claim on a connector's sync (connectorSync.js) against a real Postgres (PGlite behind the
 * real db.js): a running sync keeps its claim with a heartbeat (touchSync), so another worker never
 * claims it while it runs, however long; a sync that stopped beating (a crash) is claimable once the
 * lease has passed since its last beat; and a worker whose claim was taken over refreshes nothing.
 *
 * Time is moved by ageing the row (`started_at` back by some minutes), as the lease is read
 * against the database's NOW().
 *
 * Run: cd server && node --test stores/studioAppData/connectorSync.claim.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
let sync;

before(async () => {
    await require('../studioAppStore').initDB();
    await require('../studioAppDataStore').initDB();
    await pg.query(`INSERT INTO studio_apps (id, user_id, name) VALUES ('app-1', 'owner-1', 'Orders') ON CONFLICT DO NOTHING`);
    sync = require('./connectorSync');
}, { timeout: 120_000 });
after(close);
beforeEach(() => pg.exec('DELETE FROM studio_app_connector_sync'));

const LEASE_MINUTES = 15;
const claim = () => sync.claimSync('app-1', 'conn-1', 'owner-1', { tableKey: 'orders' });
const touch = (token) => sync.touchSync('app-1', 'conn-1', token);
/** Move the claim's clock back: the run was last heard from `minutes` earlier than it says now. */
const age = (minutes) => pg.query(`UPDATE studio_app_connector_sync SET started_at = started_at - make_interval(mins => $1)`, [minutes]);
const startedAt = async () => (await pg.query('SELECT started_at FROM studio_app_connector_sync')).rows[0]?.started_at;

test('the lease is the one the store reads', () => {
    assert.equal(sync.SYNC_STALE_MS, LEASE_MINUTES * 60_000);
});

test('a claim answers a token of its own; the state the API shows carries none', async () => {
    const first = await claim();
    assert.ok(first && typeof first.claimToken === 'string' && first.claimToken.length >= 16);
    assert.equal((await sync.getSyncState('app-1', 'conn-1')).claimToken, undefined);
    assert.equal((await sync.listSyncStates('app-1'))[0].claimToken, undefined);
});

test('only a successful holder advances private thread progress and resetting clears it', async () => {
    const old = await claim();
    await age(LEASE_MINUTES + 1);
    const holder = await claim();
    const threadProgress = { offset: 25, startedAt: holder.startedAt };
    await sync.finishSync('app-1', 'conn-1', { status: 'ok', claimToken: holder.claimToken, threadProgress });
    const other = { offset: 50, startedAt: old.startedAt };
    assert.equal(await sync.finishSync('app-1', 'conn-1', {
        status: 'ok', claimToken: old.claimToken, threadProgress: other,
    }), null);
    assert.equal((await sync.getSyncState('app-1', 'conn-1')).threadProgress, undefined);
    const current = await claim();
    assert.deepEqual(current.threadProgress, threadProgress);
    assert.equal(current.watermark, null);
    await sync.finishSync('app-1', 'conn-1', { status: 'error', claimToken: current.claimToken, threadProgress: other });
    const retry = await claim();
    assert.deepEqual(retry.threadProgress, threadProgress);
    await sync.finishSync('app-1', 'conn-1', { status: 'ok', claimToken: retry.claimToken });
    await sync.resetSyncStates('app-1', 'owner-1', ['conn-1']);
    assert.equal((await claim()).threadProgress, null);
});

test('a long running sync keeps its claim past the lease while it beats', async () => {
    const mine = await claim();
    // Forty minutes of import, a beat every ten: never once claimable by another worker.
    for (let i = 0; i < 4; i += 1) {
        await age(10);
        assert.equal(await touch(mine.claimToken), true, 'the beat keeps the claim');
        assert.equal(await claim(), null, 'another worker cannot claim a running sync');
    }
    await pg.query(`UPDATE studio_app_connector_sync SET next_run_at = NOW() - INTERVAL '1 minute'`);
    assert.deepEqual(await sync.listDueSyncs(10), [], 'nor does the schedule list it as due');
});

test('a sync that crashed 13 minutes in is not claimable two minutes later: the lease counts from its last beat', async () => {
    const mine = await claim();
    await age(13);
    await touch(mine.claimToken); // its last beat, just before the crash
    await age(2);
    assert.equal(await claim(), null, 'its import attempt may still look alive; the claim holds');
});

test('a crashed sync is claimable once the lease has passed since its last beat, with a new token', async () => {
    const mine = await claim();
    await age(10);
    await touch(mine.claimToken);
    await age(LEASE_MINUTES + 1);
    const next = await claim();
    assert.ok(next, 'the claim of a run that stopped beating lapses');
    assert.notEqual(next.claimToken, mine.claimToken);
});

test('a worker that lost its claim does not refresh it', async () => {
    const lost = await claim();
    await age(LEASE_MINUTES + 1);
    const taken = await claim();
    assert.ok(taken);
    await age(5);
    const before = await startedAt();
    assert.equal(await touch(lost.claimToken), false, 'the old token refreshes nothing');
    assert.deepEqual(await startedAt(), before);
    assert.equal(await touch(taken.claimToken), true);
    assert.ok((await startedAt()) > before, 'the holder\'s beat moves the clock');
});

test('a taken-over run does not overwrite the newer run\'s watermark when it finishes late', async () => {
    const stale = await claim();
    await age(LEASE_MINUTES + 1);
    const newer = await claim();
    assert.ok(newer, 'the stopped run is taken over');
    const done = await sync.finishSync('app-1', 'conn-1', {
        status: 'ok', watermark: '2026-12-10T12:00:00.000Z', rowsWritten: 7, claimToken: newer.claimToken,
    });
    assert.ok(done, 'the holder finishes');
    const late = await sync.finishSync('app-1', 'conn-1', {
        status: 'ok', watermark: '2026-12-01T00:00:00.000Z', rowsWritten: 3, claimToken: stale.claimToken,
    });
    assert.equal(late, null, 'the late finish of the old run writes nothing');
    const row = (await pg.query('SELECT watermark, rows_written FROM studio_app_connector_sync')).rows[0];
    assert.equal(row.watermark, '2026-12-10T12:00:00.000Z');
    assert.equal(Number(row.rows_written), 7);
    assert.equal(await touch(stale.claimToken), false);
});

test('a failed run that lost its claim records no error over the holder\'s state', async () => {
    const stale = await claim();
    await age(LEASE_MINUTES + 1);
    const newer = await claim();
    const late = await sync.finishSync('app-1', 'conn-1', {
        status: 'error', error: 'boom', errorCode: 'rate_limited', claimToken: stale.claimToken,
    });
    assert.equal(late, null);
    const state = await sync.getSyncState('app-1', 'conn-1');
    assert.equal(state.status, 'running');
    assert.equal(state.lastErrorCode ?? null, null);
    assert.equal(await touch(newer.claimToken), true, 'the holder still holds its claim');
});

test('a failure stores its code; an ok run stores the truncated flag', async () => {
    const first = await claim();
    await sync.finishSync('app-1', 'conn-1', { status: 'error', error: 'slow down', errorCode: 'rate_limited', claimToken: first.claimToken });
    assert.equal((await sync.getSyncState('app-1', 'conn-1')).lastErrorCode, 'rate_limited');
    const second = await claim();
    await sync.finishSync('app-1', 'conn-1', { status: 'ok', truncated: true, claimToken: second.claimToken });
    const state = await sync.getSyncState('app-1', 'conn-1');
    assert.equal(state.truncated, true);
    assert.equal(state.lastErrorCode ?? null, null);
});

test('a finished sync, or one without a token, is never refreshed', async () => {
    const mine = await claim();
    await sync.finishSync('app-1', 'conn-1', { status: 'ok' });
    assert.equal(await touch(mine.claimToken), false);
    assert.equal(await startedAt(), null);
    assert.equal(await touch(null), false);
    assert.equal(await touch(''), false);
});

test('the due list holds only the syncs of apps on this server\'s engine', async () => {
    await pg.query(`INSERT INTO studio_app_connector_sync (app_id, connector_id, owner_user_id, status, next_run_at)
        VALUES ('app-1', 'conn-1', 'owner-1', 'idle', NOW() - INTERVAL '1 minute')`);
    await pg.query(`UPDATE studio_apps SET engine = 'sqlite' WHERE id = 'app-1'`);
    const due = async (engine) => (await sync.listDueSyncs(10, { engine })).map((s) => `${s.appId}:${s.connectorId}`);
    assert.deepEqual(await due('sqlite'), ['app-1:conn-1']);
    // A Postgres server whose start has not moved the app yet (or could not): the sync waits, uncounted.
    assert.deepEqual(await due('pg'), []);
    const row = (await pg.query('SELECT status, consecutive_errors, last_error FROM studio_app_connector_sync')).rows[0];
    assert.deepEqual(row, { status: 'idle', consecutive_errors: 0, last_error: null }, 'nothing was claimed and no failure was counted');
    // The app has moved: its sync is due at once.
    await pg.query(`UPDATE studio_apps SET engine = 'pg' WHERE id = 'app-1'`);
    assert.deepEqual(await due('pg'), ['app-1:conn-1']);
    assert.deepEqual(await due('sqlite'), [], 'and a server still on SQLite leaves it alone');
    await pg.query(`UPDATE studio_apps SET engine = 'sqlite' WHERE id = 'app-1'`);
});

test('failed first attempts never promote historical backfill to live actions', async () => {
    for (let n = 0; n < 2; n++) {
        const first = await claim();
        assert.equal(first.lastRunAt, null);
        await sync.finishSync('app-1', 'conn-1', { status: 'error', errorCode: 'rate_limited', claimToken: first.claimToken });
        assert.ok((await sync.getSyncState('app-1', 'conn-1')).lastRunAt);
    }
    const retry = await claim();
    assert.equal(retry.lastRunAt, null);
    await sync.finishSync('app-1', 'conn-1', { status: 'ok', claimToken: retry.claimToken });
    assert.ok((await claim()).lastRunAt);
});
