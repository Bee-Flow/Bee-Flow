'use strict';

/**
 * The store of the watch after a go-live (./goLiveWatch.mts) against a REAL Postgres (PGlite): the
 * numbers per version (only finished runs of the published copy, in the window), and the life of a
 * watch (a newer go-live supersedes it, it closes once).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioApp/goLiveWatch.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { pgliteDb } = require('../../testUtils/pgliteDb');
const { GOLIVE_DDL } = require('./goLiveSchema.mts');
const { makeGoLiveWatchStore } = require('./goLiveWatch.mts');

const { pg, db } = pgliteDb();
const store = makeGoLiveWatchStore(db);
const ALL = { from: null, to: null };

before(async () => {
    await pg.exec(`CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT, organization_id TEXT,
        is_published BOOLEAN NOT NULL DEFAULT FALSE, published_version INT, published_definition JSONB)`);
    await pg.exec(`CREATE TABLE studio_app_action_runs (id SERIAL PRIMARY KEY, app_id TEXT NOT NULL, action_id TEXT NOT NULL, origin TEXT NOT NULL,
        draft BOOLEAN NOT NULL DEFAULT FALSE, dry_run BOOLEAN NOT NULL DEFAULT FALSE, definition_version INT, status TEXT NOT NULL,
        error_code TEXT, duration_ms INT, trigger_id TEXT, started_at TIMESTAMPTZ NOT NULL DEFAULT '2026-12-10T09:00:00Z')`);
    await pg.exec(GOLIVE_DDL);
    await pg.exec(`INSERT INTO studio_apps (id, user_id, name, is_published, published_version, published_definition)
        VALUES ('app_1', 'owner', 'Orders', TRUE, 5, '{"actions":{}}')`);
    const runs = [];
    for (let i = 1; i <= 20; i += 1) runs.push(`('app_1', 'act_a', 'click', 5, '${i <= 2 ? 'error' : 'success'}', ${i <= 2 ? "'timeout'" : 'NULL'}, ${i * 10}, NULL)`);
    runs.push("('app_1', 'act_a', 'trigger', 5, 'success', NULL, 50, 'trg_1')", "('app_1', 'act_a', 'trigger', 5, 'success', NULL, 50, 'trg_1')");
    // Not counted: still running, a draft run, a dry run, another version.
    runs.push("('app_1', 'act_a', 'click', 5, 'running', NULL, NULL, NULL)", "('app_1', 'act_a', 'click', 4, 'error', 'old_code', 10, NULL)");
    await pg.exec(`INSERT INTO studio_app_action_runs (app_id, action_id, origin, definition_version, status, error_code, duration_ms, trigger_id) VALUES ${runs.join(', ')}`);
    await pg.exec(`INSERT INTO studio_app_action_runs (app_id, action_id, origin, definition_version, status, error_code, duration_ms, draft, dry_run) VALUES
        ('app_1', 'act_a', 'click', 5, 'error', 'draft_only', 10, TRUE, FALSE), ('app_1', 'act_a', 'click', 5, 'error', 'dry_only', 10, FALSE, TRUE)`);
});
after(async () => { await pg.close(); });

test('the numbers of one version: runs, errors and p95 per action and origin, codes, trigger runs', async () => {
    assert.deepEqual(await store.actionStats('app_1', 5, ALL), [
        { actionId: 'act_a', origin: 'click', runs: 20, errors: 2, p95Ms: 190.5 },
        { actionId: 'act_a', origin: 'trigger', runs: 2, errors: 0, p95Ms: 50 },
    ]);
    assert.deepEqual(await store.errorCodes('app_1', 5, ALL), [{ actionId: 'act_a', origin: 'click', codes: ['timeout'] }]);
    assert.deepEqual(await store.errorCodes('app_1', 4, ALL), [{ actionId: 'act_a', origin: 'click', codes: ['old_code'] }]);
    assert.deepEqual(await store.triggerRuns('app_1', 5, ALL), [{ triggerId: 'trg_1', runs: 2 }]);
    assert.deepEqual(await store.actionStats('app_1', 5, { from: '2026-12-10T10:00:00Z', to: null }), [], 'the window bounds the runs');
});

test('a newer go-live supersedes the open watch; a watch closes once', async () => {
    const first = await store.startWatch('app_1', { version: 4, previousVersion: 3, previousLiveAt: null, hours: 24 });
    const second = await store.startWatch('app_1', { version: 5, previousVersion: 4, previousLiveAt: '2026-12-01T00:00:00Z', hours: 24 });
    const open = await store.openWatches(10);
    assert.deepEqual(open.map((w) => [w.id, w.version, w.previousVersion, w.ownerId, w.appName, w.liveVersion]), [[second.id, 5, 4, 'owner', 'Orders', 5]]);
    assert.equal(Date.parse(second.endsAt) - Date.parse(second.startedAt), 24 * 3600 * 1000);
    assert.equal((await pg.query('SELECT status FROM studio_app_golive_watch WHERE id = $1', [first.id])).rows[0].status, 'superseded');
    assert.equal(await store.closeWatch(second.id, 'alerted', [{ code: 'error_rate', actionId: 'act_a' }]), true);
    assert.equal(await store.closeWatch(second.id, 'green'), false, 'already closed');
    const latest = await store.latestWatch('app_1');
    assert.deepEqual([latest.status, latest.findings], ['alerted', [{ code: 'error_rate', actionId: 'act_a' }]]);
});

test('a pass with a limit takes the watches looked at longest ago first, so each gets its turn; 0 takes all', async () => {
    await pg.exec(`INSERT INTO studio_apps (id, user_id, name, is_published, published_version) VALUES
        ('app_2', 'owner', 'Two', TRUE, 2), ('app_3', 'owner', 'Three', TRUE, 2), ('app_4', 'owner', 'Four', TRUE, 2)`);
    const ids = [];
    for (const app of ['app_2', 'app_3', 'app_4']) ids.push((await store.startWatch(app, { version: 2, previousVersion: 1, previousLiveAt: null, hours: 24 })).id);
    const seen = [];
    for (let pass = 0; pass < 3; pass += 1) seen.push(...(await store.openWatches(1)).map((w) => w.id));
    assert.deepEqual([...seen].sort(), [...ids].sort(), 'three passes of one reach three different watches');
    assert.equal((await store.openWatches(0)).length, 3);
});
