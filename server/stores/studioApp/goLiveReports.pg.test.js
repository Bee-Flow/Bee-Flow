'use strict';

/**
 * The store of the check before publication against a REAL Postgres (PGlite, in-process), with the
 * DDL and columns the app ships (exported by the store module, not retyped).
 *
 * Run: cd server && node --test stores/studioApp/goLiveReports.pg.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { pgliteDb } = require('../../testUtils/pgliteDb');
const { makeGoLiveReportStore, GOLIVE_DDL, GOLIVE_COLUMNS } = require('./goLiveReports.mts');

const { pg, db } = pgliteDb();
let days = 365;
const store = makeGoLiveReportStore(db, { keepDays: () => days });

before(async () => {
    await pg.exec(`CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
        is_published BOOLEAN NOT NULL DEFAULT FALSE, published_version INT, published_definition JSONB)`);
    await pg.exec(`CREATE TABLE studio_app_versions (id TEXT PRIMARY KEY, app_id TEXT NOT NULL, user_id TEXT NOT NULL,
        definition JSONB NOT NULL, summary TEXT, created_at TIMESTAMPTZ DEFAULT clock_timestamp())`);
    await pg.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_old', 'owner')");
    await pg.exec(GOLIVE_DDL);
    for (const sql of GOLIVE_COLUMNS) await pg.exec(sql);
    // The columns are idempotent: a second start changes nothing.
    for (const sql of GOLIVE_COLUMNS) await pg.exec(sql);
    await pg.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_new', 'owner')");
});
after(async () => { await pg.close(); });

test('an app that exists when the columns arrive is marked as existing before; a later one is not', async () => {
    assert.equal((await store.appState('app_old')).preexisting, true);
    assert.equal((await store.appState('app_new')).preexisting, false);
    assert.equal(await store.appState('app_missing'), null);
});

test('the baseline is recorded exactly once', async () => {
    assert.equal(await store.markBaseline('app_old'), true);
    assert.equal(await store.markBaseline('app_old'), false);
    assert.ok((await store.appState('app_old')).baselineAt);
});

test('a report is found again by its fingerprint and verdict, and the newest wins', async () => {
    const red = await store.saveReport('app_new', { fingerprint: 'fp1', tier: 'full', verdict: 'failed', report: { codes: ['tests_red'] }, createdBy: 'u1' });
    assert.equal(red.verdict, 'failed');
    assert.equal(await store.reportFor('app_new', 'fp1'), null);
    const green = await store.saveReport('app_new', { fingerprint: 'fp1', tier: 'full', verdict: 'passed', report: { tests: [{ id: 't1', revision: 2 }] } });
    assert.equal((await store.reportFor('app_new', 'fp1')).id, green.id);
    assert.equal(await store.reportFor('app_new', 'fp2'), null);
    assert.equal((await store.latestReport('app_new')).id, green.id);
    assert.deepEqual((await store.getReport('app_new', green.id)).report.tests, [{ id: 't1', revision: 2 }]);
    assert.equal(await store.getReport('app_old', green.id), null, 'another app cannot read it');
});

test('reports past the retention go when a new one is added; 0 keeps every one', async () => {
    await pg.query("UPDATE studio_app_golive_reports SET created_at = NOW() - INTERVAL '400 days' WHERE app_id = 'app_new'");
    days = 0;
    await store.saveReport('app_new', { fingerprint: 'fp3', tier: 'fast', verdict: 'passed', report: {} });
    assert.equal((await pg.query("SELECT COUNT(*)::int AS n FROM studio_app_golive_reports WHERE app_id = 'app_new'")).rows[0].n, 3);
    days = 365;
    await store.saveReport('app_new', { fingerprint: 'fp4', tier: 'fast', verdict: 'passed', report: {} });
    assert.equal((await pg.query("SELECT COUNT(*)::int AS n FROM studio_app_golive_reports WHERE app_id = 'app_new'")).rows[0].n, 2);
});

test('a dropped name keeps its reason; a later reason replaces it', async () => {
    await store.recordRemovedNames('app_new', [{ kind: 'field', name: 'orders.note', reason: 'not used' }], 'u1');
    await store.recordRemovedNames('app_new', [{ kind: 'field', name: 'orders.note', reason: 'moved to comments' }, { kind: 'screen', name: 'scr_admin', reason: 'merged' }], 'u2');
    const names = await store.listRemovedNames('app_new');
    assert.deepEqual(names.map((n) => [n.kind, n.name, n.reason, n.createdBy]), [
        ['field', 'orders.note', 'moved to comments', 'u2'],
        ['screen', 'scr_admin', 'merged', 'u2'],
    ]);
    assert.deepEqual(names.map((n) => n.reasonMsg), [null, null], 'a person\'s own words have no key');
});

test('a reason Bee Flow gives keeps its key and values; a made-up key and an older row read as their text', async () => {
    const given = { key: 'studio_removed_names.field_replaced', values: { to: 'amount_new' } };
    await store.recordRemovedNames('app_new', [
        { kind: 'field', name: 'orders.amount', reason: 'Replaced by "amount_new" through its change route.', reasonMsg: given },
        { kind: 'field', name: 'orders.other', reason: 'x', reasonMsg: { key: 'studio_builders.owner_only' } },
    ], 'u1');
    await pg.query("INSERT INTO studio_app_removed_names (app_id, kind, name, reason) VALUES ('app_new', 'table', 'old', 'Kept before keys')");
    const byName = new Map((await store.listRemovedNames('app_new')).map((n) => [n.name, n]));
    assert.deepEqual(byName.get('orders.amount').reasonMsg, given);
    assert.equal(byName.get('orders.other').reasonMsg, null, 'only the keys of the reasons Bee Flow gives');
    assert.deepEqual([byName.get('old').reason, byName.get('old').reasonMsg], ['Kept before keys', null]);
});

test('the newest publication snapshot carries its model, version and report', async () => {
    assert.equal(await store.lastPublication('app_new'), null);
    await pg.query(`INSERT INTO studio_app_versions (id, app_id, user_id, definition, summary, lane)
        VALUES ('v1', 'app_new', 'owner', '{"a":1}', 'Published', 'published'), ('v2', 'app_new', 'owner', '{"a":2}', 'AI change', 'checkpoint')`);
    assert.equal(await store.stampPublication('app_new', { dataModel: { tables: [] }, publishedVersion: 3 }), true);
    assert.equal(await store.stampPublication('app_new', { reportId: 'glr_x', tests: [{ id: 't1', name: 'approve', revision: 2 }] }), true, 'a later stamp keeps what the first one wrote');
    const snap = await store.lastPublication('app_new');
    assert.deepEqual([snap.id, snap.definition, snap.dataModel, snap.publishedVersion, snap.reportId], ['v1', { a: 1 }, { tables: [] }, 3, 'glr_x']);
    assert.deepEqual(snap.tests, [{ id: 't1', name: 'approve', revision: 2 }]);
});

test('rows written before the lanes are sorted by their summary at the next start', async () => {
    await pg.query(`INSERT INTO studio_app_versions (id, app_id, user_id, definition, summary)
        VALUES ('v_legacy', 'app_old', 'owner', '{"a":0}', 'Published')`);
    for (const sql of GOLIVE_COLUMNS) await pg.exec(sql);
    assert.equal((await pg.query("SELECT lane FROM studio_app_versions WHERE id = 'v_legacy'")).rows[0].lane, 'published');
    assert.equal((await pg.query("SELECT lane FROM studio_app_versions WHERE id = 'v2'")).rows[0].lane, 'checkpoint');
});

test('the live snapshot is the one the app points at, else the newest publication', async () => {
    await pg.query(`INSERT INTO studio_app_versions (id, app_id, user_id, definition, summary, lane)
        VALUES ('v3', 'app_new', 'owner', '{"a":3}', 'Published', 'published')`);
    assert.equal((await store.lastPublication('app_new')).id, 'v3');
    await pg.query("UPDATE studio_apps SET published_snapshot_id = 'v1' WHERE id = 'app_new'");
    assert.equal((await store.lastPublication('app_new')).id, 'v1');
    await pg.query("UPDATE studio_apps SET published_snapshot_id = NULL WHERE id = 'app_new'");
});

test('the history marks the pointed snapshot Live only while the app is published', async () => {
    await pg.query("UPDATE studio_apps SET published_snapshot_id = 'v1', is_published = TRUE WHERE id = 'app_new'");
    const liveOf = async () => (await store.publishedRows('app_new', {})).filter((r) => r.live).map((r) => r.id);
    assert.deepEqual(await liveOf(), ['v1']);
    await pg.query("UPDATE studio_apps SET is_published = FALSE WHERE id = 'app_new'");
    assert.deepEqual(await liveOf(), [], 'unpublishing keeps the pointer, but nothing is live');
    await pg.query("UPDATE studio_apps SET published_snapshot_id = NULL WHERE id = 'app_new'");
});

test('the app policy column holds the stricter setting', async () => {
    assert.equal(await store.setPolicy('app_new', 'block'), true);
    assert.equal((await store.appState('app_new')).policy, 'block');
});

test('the history reads the table names of older publications in one query, without their fields', async () => {
    await pg.query(`INSERT INTO studio_app_versions (id, app_id, user_id, definition, summary, lane, data_model)
        VALUES ('v_tables', 'app_new', 'owner', '{"a":4}', 'Published', 'published',
                '{"tables":[{"id":"tbl_1","key":"orders","name":"Orders","fields":[{"key":"note"}]}]}')`);
    const tables = await store.publishedTables('app_new', ['v_tables', 'v1', 'v_missing']);
    assert.deepEqual(tables.get('v_tables'), [{ id: 'tbl_1', key: 'orders', name: 'Orders' }]);
    assert.equal(tables.has('v_missing'), false);
    assert.deepEqual([...(await store.publishedTables('app_new', [])).keys()], []);
});
