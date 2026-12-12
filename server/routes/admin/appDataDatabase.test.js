'use strict';

/**
 * Where app data is kept, for the platform admin: the route (routes/admin/appDataDatabase.mts) is
 * behind the super-admin gate and serves the status; the status (stores/appDataDbStatus.mts) warns
 * above 20 GB of warehouse data in the core database, counts only the apps whose data is there, and
 * stays quiet with the warning switched off.
 */

const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const h = require('../../testUtils/routeHarness');
const { newPglite } = require('../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { makeAppDataDatabaseRouter } = require('./appDataDatabase.mts');
const { appDataDatabaseStatus } = require('../../stores/appDataDbStatus.mts');

const GIB = 1024 * 1024 * 1024;
const db = { pg: null };

before(async () => {
    db.pg = newPglite();
    await db.pg.exec(`CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'pg',
                          data_database TEXT NOT NULL DEFAULT 'core', data_move_error TEXT, twin_of TEXT);
                      CREATE TABLE studio_app_wh_usage (app_id TEXT PRIMARY KEY, bytes BIGINT NOT NULL DEFAULT 0)`);
});
after(async () => { await db.pg.close(); });
afterEach(async () => {
    delete process.env.STUDIO_APP_DATABASE_WARN_BYTES;
    await db.pg.exec('DELETE FROM studio_app_wh_usage; DELETE FROM studio_apps');
});

async function seed(rows) {
    for (const [id, where, bytes, error = null] of rows) {
        await db.pg.query('INSERT INTO studio_apps (id, user_id, data_database, data_move_error) VALUES ($1, $2, $3, $4)', [id, 'u', where, error]);
        await db.pg.query('INSERT INTO studio_app_wh_usage (app_id, bytes) VALUES ($1, $2)', [id, bytes]);
    }
}
const status = () => appDataDatabaseStatus({ coreRun: pgliteQuery(db.pg), appRun: null, reachable: async () => true, moving: () => false });

test('the route is behind the super-admin gate', async () => {
    const refuse = (_req, res) => res.status(403).json({ error: 'forbidden' });
    let asked = false;
    const api = h.serve('/api/admin/app-data-database', makeAppDataDatabaseRouter({ requireSuperAdmin: refuse, status: async () => { asked = true; return {}; } }));
    try {
        const res = await api.call('GET', '/api/admin/app-data-database');
        assert.equal(res.status, 403);
        assert.equal(asked, false);
    } finally { await api.close(); }
});

test('the route serves the status, and a status that cannot be read is a 503', async () => {
    const pass = (_req, _res, next) => next();
    const ok = h.serve('/api/admin/app-data-database', makeAppDataDatabaseRouter({ requireSuperAdmin: pass, status: async () => ({ separate: false, warn: true }) }));
    const broken = h.serve('/api/admin/app-data-database', makeAppDataDatabaseRouter({ requireSuperAdmin: pass, status: async () => { throw new Error('down'); } }));
    try {
        const res = await ok.call('GET', '/api/admin/app-data-database');
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, { separate: false, warn: true });
        const failed = await broken.call('GET', '/api/admin/app-data-database');
        assert.equal(failed.status, 503);
        assert.equal(failed.body.code, 'app_data_status_unavailable');
    } finally { await ok.close(); await broken.close(); }
});

test('above 20 GB of warehouse data in the core database the admin is warned', async () => {
    await seed([['a1', 'core', 15 * GIB], ['a2', 'core', 6 * GIB], ['a3', 'core', 0, 'move failed']]);
    const s = await status();
    assert.equal(s.warnBytes, 20 * GIB);
    assert.equal(s.warehouseBytesOnCore, 21 * GIB);
    assert.equal(s.warn, true);
    assert.deepEqual(s.apps, { core: 3, app: 0, failed: 1 });
    assert.equal(s.separate, false);
    assert.equal(s.role, null);
});

test('below the limit, or with data in the app database, there is no warning', async () => {
    await seed([['a1', 'core', 19 * GIB], ['a2', 'app', 40 * GIB]]);
    const s = await status();
    assert.equal(s.warehouseBytesOnCore, 19 * GIB);
    assert.equal(s.warn, false);
    assert.deepEqual(s.apps, { core: 1, app: 1, failed: 0 });
});

test('STUDIO_APP_DATABASE_WARN_BYTES sets the limit, and 0 switches the warning off', async () => {
    await seed([['a1', 'core', 30 * GIB]]);
    process.env.STUDIO_APP_DATABASE_WARN_BYTES = String(10 * GIB);
    assert.equal((await status()).warn, true);
    process.env.STUDIO_APP_DATABASE_WARN_BYTES = '0';
    const off = await status();
    assert.equal(off.warn, false);
    assert.equal(off.warnBytes, 0);
});

test('a server without a warehouse usage table counts nothing', async () => {
    const bare = newPglite();
    try {
        await bare.exec(`CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT, engine TEXT, data_database TEXT, data_move_error TEXT, twin_of TEXT)`);
        const s = await appDataDatabaseStatus({ coreRun: pgliteQuery(bare), appRun: null, reachable: async () => true, moving: () => false });
        assert.equal(s.warehouseBytesOnCore, 0);
        assert.equal(s.warn, false);
    } finally { await bare.close(); }
});
