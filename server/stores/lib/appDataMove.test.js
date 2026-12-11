'use strict';

/**
 * The move of app data from the core database to the app database (stores/lib/appDataMove.mts and
 * the pass of boot/startupAppDataDatabase.mts) on two real Postgres databases (two PGlites): a
 * move that stops half-way goes on at the next start without losing a row, and the old copy goes
 * only once the app database holds the new one.
 */

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { newPglite } = require('../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { moveAppData, dropCoreCopy } = require('./appDataMove.mts');
const { runMovePass, startAppDataDatabase, checkAppsElsewhere } = require('../../boot/startupAppDataDatabase.mts');
const appData = require('../appDataDb.mts');

const h = { core: null, app: null };
const quiet = { info() {}, warn() {}, error() {} };

/** A connection stand-in over one PGlite; `fail(sql)` may throw before a statement is sent. */
const clientOf = (pg, fail = () => {}) => async () => ({
    query: async (sql, params) => { fail(String(sql)); return pgliteQuery(pg)(sql, params); },
    release() {},
});

function deps(over = {}) {
    return {
        coreRun: pgliteQuery(h.core),
        corePool: { connect: clientOf(h.core) },
        appClient: clientOf(h.app),
        invalidate: () => {},
        log: quiet,
        ...over,
    };
}
const moveDeps = (over = {}) => ({ coreClient: clientOf(h.core), appClient: clientOf(h.app), chunkRows: 3, ...over });

async function seedApp(id, rows) {
    await h.core.query(`INSERT INTO studio_apps (id, user_id, engine) VALUES ($1, 'owner', 'pg')`, [id]);
    await h.core.exec(`CREATE SCHEMA "app_${id}"; CREATE TABLE "app_${id}".items (id TEXT PRIMARY KEY, n INT)`);
    for (let i = 0; i < rows; i++) await h.core.query(`INSERT INTO "app_${id}".items VALUES ($1, $2)`, [`r${i}`, i]);
}
const count = async (pg, sql, params) => Number((await pg.query(sql, params)).rows[0].n);
const schemaIn = (pg, id) => count(pg, `SELECT count(*) AS n FROM pg_namespace WHERE nspname = $1`, [`app_${id}`]);
const rowsIn = (pg, id) => count(pg, `SELECT count(*) AS n FROM "app_${id}".items`);
const location = async (id) => (await h.core.query('SELECT data_database, data_move_error FROM studio_apps WHERE id = $1', [id])).rows[0];

beforeEach(async () => {
    h.core = newPglite();
    h.app = newPglite();
    await h.core.exec(`CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'sqlite',
        data_database TEXT NOT NULL DEFAULT 'core', data_move_error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
});
afterEach(async () => { await h.core.close(); await h.app.close(); });

test('an app moves: its rows are in the app database, its row names it, the core copy is gone', async () => {
    await seedApp('a1', 8);
    const result = await moveAppData(moveDeps(), 'a1');
    assert.deepEqual(result, { id: 'a1', status: 'moved', tables: 1, rows: 8 });
    assert.equal(await rowsIn(h.app, 'a1'), 8);
    assert.equal((await location('a1')).data_database, 'app');
    assert.equal(await schemaIn(h.core, 'a1'), 0);
    assert.equal((await moveAppData(moveDeps(), 'a1')).status, 'skipped', 'a moved app is not moved twice');
});

test('the core copy is dropped in the same core transaction as the flip, after the app database committed', async () => {
    await seedApp('a1', 2);
    const core = [];
    const app = [];
    const seen = (list) => (sql) => { list.push(sql.trim().split(/\s+/).slice(0, 2).join(' ')); };
    await moveAppData(moveDeps({ coreClient: clientOf(h.core, seen(core)), appClient: clientOf(h.app, seen(app)) }), 'a1');
    assert.equal(core.filter((s) => s === 'BEGIN').length, 1, 'one core transaction: no second one drops the copy later');
    const drop = core.indexOf('DROP SCHEMA');
    assert.ok(drop > core.indexOf('UPDATE studio_apps') && drop < core.indexOf('COMMIT'), 'the drop sits between the flip and the core commit');
    assert.equal(await schemaIn(h.core, 'a1'), 0);
});

test('a move stopped between the two commits goes on at the next start, without losing a row', async () => {
    await seedApp('a1', 10);
    let crash = true;
    const dying = moveDeps({ coreClient: clientOf(h.core, (sql) => { if (sql === 'COMMIT' && crash) { crash = false; throw new Error('server stopped'); } }) });
    await assert.rejects(moveAppData(dying, 'a1'), /server stopped/);
    assert.equal((await location('a1')).data_database, 'core', 'the row still names the core database');
    assert.equal(await rowsIn(h.core, 'a1'), 10, 'the core copy is untouched');
    assert.equal(await schemaIn(h.app, 'a1'), 1, 'the app database holds a copy nobody was served from');
    await h.core.query(`INSERT INTO "app_a1".items VALUES ('late', 99)`); // written after the stop, still in the core database

    const summary = await runMovePass(deps());
    assert.equal(summary.moved, 1);
    assert.equal(await rowsIn(h.app, 'a1'), 11, 'the copy was made again, with the row written in between');
    assert.equal((await location('a1')).data_database, 'app');
    assert.equal(await schemaIn(h.core, 'a1'), 0);
});

test('a pass that fails on one app moves the others, records why, and the next pass finishes the job', async () => {
    await seedApp('a1', 4);
    await seedApp('a2', 5);
    let fail = true;
    // The database's own message can quote a value of a row: only its code and table are kept.
    const flaky = deps({ appClient: clientOf(h.app, (sql) => { if (fail && sql.includes('"app_a2"') && sql.startsWith('CREATE SCHEMA')) throw Object.assign(new Error('could not write value "Sanne de Vries"'), { code: '53100', table: 'deals' }); }) });
    const first = await runMovePass(flaky);
    assert.equal(first.moved, 1);
    assert.deepEqual(first.failed.map((f) => f.id), ['a2']);
    assert.equal((await location('a2')).data_move_error, 'database error 53100 on table deals');
    assert.doesNotMatch(JSON.stringify(first.failed), /Sanne/);
    assert.equal(await rowsIn(h.core, 'a2'), 5, 'the failed app keeps its data where it was');
    fail = false;
    const second = await runMovePass(deps());
    assert.deepEqual([second.total, second.moved, second.failed.length], [1, 1, 0]);
    assert.equal(await rowsIn(h.app, 'a1'), 4);
    assert.equal(await rowsIn(h.app, 'a2'), 5);
    assert.equal((await location('a2')).data_move_error, null);
});

test('an old core copy goes at the next pass, but only when the app database holds the app', async () => {
    await seedApp('a1', 3);
    await seedApp('a2', 3);
    await moveAppData(moveDeps(), 'a1');
    // Stopped before the core copy was dropped: the row names the app database, the old copy is still here.
    await h.core.exec(`CREATE SCHEMA "app_a1"; CREATE TABLE "app_a1".items (id TEXT)`);
    // A row that names the app database while the app database never got the schema: another database is configured.
    await h.core.query(`UPDATE studio_apps SET data_database = 'app' WHERE id = 'a2'`);
    const summary = await runMovePass(deps());
    assert.equal(summary.leftoversDropped, 1);
    assert.equal(await schemaIn(h.core, 'a1'), 0);
    assert.equal(await schemaIn(h.core, 'a2'), 1, 'never dropped without the copy in the app database');
    assert.equal(await dropCoreCopy(moveDeps(), 'a2'), false);
});

test('an app without a schema moves by its row alone, and an app on another engine stays', async () => {
    await h.core.query(`INSERT INTO studio_apps (id, user_id, engine) VALUES ('empty', 'owner', 'pg'), ('old', 'owner', 'sqlite')`);
    const summary = await runMovePass(deps());
    assert.deepEqual([summary.total, summary.moved], [1, 1]);
    assert.equal((await location('empty')).data_database, 'app');
    assert.equal((await location('old')).data_database, 'core');
});

test('the boot phase does nothing without a separate app database, and waits for the move from SQLite', async () => {
    assert.equal(startAppDataDatabase({ dialect: 'pg', separate: () => false }), null);
    assert.equal(startAppDataDatabase({ dialect: 'sqlite', separate: () => true }), null);
    await seedApp('a1', 2);
    let release;
    const before = new Promise((resolve) => { release = resolve; });
    const run = startAppDataDatabase({ ...deps(), dialect: 'pg', separate: () => true, before, ready: async () => {}, appRun: pgliteQuery(h.app), followUpPasses: 0, lockAttempts: 1, corePool: { connect: clientOf(h.core) } });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal((await location('a1')).data_database, 'core', 'nothing moves before the move from SQLite ended');
    release();
    await run;
    assert.equal((await location('a1')).data_database, 'app');
});

test('a server without an app database serves the core database whatever it saw at start, and says so once for moved apps', async () => {
    const lines = [];
    const log = { ...quiet, error: (l) => lines.push(l) };
    assert.equal(appData.dataLocation({}), 'core', 'the engine refuses an app whose row names the app database, from the first request');
    assert.equal(await checkAppsElsewhere({ coreRun: pgliteQuery(h.core), ready: async () => {}, log }), 0);
    assert.deepEqual(lines, []);
    await h.core.query(`INSERT INTO studio_apps (id, user_id, engine, data_database) VALUES ('moved', 'owner', 'pg', 'app')`);
    assert.equal(await checkAppsElsewhere({ coreRun: pgliteQuery(h.core), ready: async () => {}, log }), 1);
    assert.match(lines[0], /STUDIO_APP_DATABASE_URL is not set/);
});
