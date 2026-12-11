'use strict';

/**
 * The tenant isolation matrix (tenantIsolation.matrix.test.js) once more, with App Studio data in a
 * database of its own (STUDIO_APP_DATABASE_URL, stores/appDataDb.mts): the core tables in one
 * PGlite, the app data in a second. Every app the fixtures make has its data there, and every read
 * and write of it passes the ownership check against the core database first, so the same refusals
 * must hold.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test tenantIsolation.matrix.appDatabase.test.js
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');

// Before any store loads: the store picks its database when it is first required.
process.env.CORE_DATABASE_URL = 'postgresql://beeflow@core-db:5432/beeflow_core';
process.env.STUDIO_APP_DATABASE_URL = 'postgresql://beeflow_app_data@app-db:5432/beeflow_app_data';
process.env.STUDIO_APP_ENGINE = 'pg';

const { newPglite } = require('./testUtils/pgliteTemplate');
const { pgliteQuery } = require('./testUtils/pglitePool');
const appData = require('./stores/appDataDb.mts');

const appPg = newPglite();
const sent = { n: 0 };
const run = pgliteQuery(appPg);
const query = (sql, params) => { sent.n++; return run(sql, params); };
appData._setAppDataPoolForTests({ query, connect: async () => ({ query, release() {} }) });

require('./tenantIsolation.matrix.test.js');

test('the fixtures\' apps keep their data in the app database', async () => {
    assert.equal(appData.isSeparate(), true);
    const { rows } = await require('./db').run(`SELECT data_database, count(*)::int AS n FROM studio_apps GROUP BY data_database`);
    assert.deepEqual(rows.map((r) => r.data_database), ['app'], JSON.stringify(rows));
    assert.ok(rows[0].n > 0);
    assert.ok(sent.n > 0, 'the owners\' calls reached the app database');
});

after(async () => {
    appData._setAppDataPoolForTests(null);
    await appPg.close();
});
