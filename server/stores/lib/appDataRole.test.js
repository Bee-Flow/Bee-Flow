'use strict';

/**
 * The database user for app data (stores/lib/appDataRole.mts) on a real Postgres: it creates and
 * uses its own schemas, and a query of it on a platform table is a permission error. The start of
 * the server warns about a user with more rights (stores/appDataDbStatus.mts).
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { newPglite } = require('../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { appDataRoleSql } = require('./appDataRole.mts');
const { appDataRoleFacts, roleWarningLine } = require('../appDataDbStatus.mts');

const h = { pg: null };
before(async () => {
    h.pg = newPglite();
    // Platform tables, made by the core database's user (here the superuser PGlite runs as).
    await h.pg.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT); INSERT INTO users VALUES ('u1', 'a@x.test');
                     CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT)`);
});
after(async () => { await h.pg.close(); });

test('the statements make a user without special rights, and the app database it owns', () => {
    const sql = appDataRoleSql({ role: 'beeflow_app_data', database: 'beeflow_app_data', password: "it's" });
    assert.equal(sql.length, 2);
    assert.match(sql[0], /^CREATE ROLE "beeflow_app_data" LOGIN PASSWORD 'it''s' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS$/);
    assert.equal(sql[1], 'CREATE DATABASE "beeflow_app_data" OWNER "beeflow_app_data"');
});

test('the app data user works in its own schema, and a query on a platform table is a permission error', async () => {
    for (const statement of appDataRoleSql({ role: 'app_data' })) await h.pg.exec(statement);
    // As the owner of the app database it may create schemas there; on this one database, the grant says the same.
    await h.pg.exec('GRANT CREATE ON DATABASE postgres TO app_data');
    await h.pg.exec('SET ROLE app_data');
    try {
        await h.pg.exec('CREATE SCHEMA "app_x"; CREATE TABLE "app_x".t (v TEXT); INSERT INTO "app_x".t VALUES (\'ok\')');
        assert.deepEqual((await h.pg.query('SELECT v FROM "app_x".t')).rows, [{ v: 'ok' }]);
        for (const sql of ['SELECT * FROM users', 'SELECT * FROM studio_apps', "UPDATE studio_apps SET user_id = 'me'", "DELETE FROM users"]) {
            await assert.rejects(h.pg.query(sql), (e) => e.code === '42501' && /permission denied/.test(e.message), sql);
        }
        const facts = await appDataRoleFacts(pgliteQuery(h.pg), { CORE_DATABASE_URL: 'postgresql://beeflow@db/core', STUDIO_APP_DATABASE_URL: 'postgresql://app_data@db/app' });
        assert.deepEqual(facts, { superuser: false, sameUserAsCore: false });
        assert.equal(roleWarningLine(facts), null);
    } finally {
        await h.pg.exec('RESET ROLE');
    }
});

test('a superuser, or the core database\'s own user, gets a warning at start', async () => {
    const facts = await appDataRoleFacts(pgliteQuery(h.pg), { CORE_DATABASE_URL: 'postgresql://beeflow@db/core', STUDIO_APP_DATABASE_URL: 'postgresql://beeflow@db/app' });
    assert.deepEqual(facts, { superuser: true, sameUserAsCore: true });
    assert.match(roleWarningLine(facts), /is a superuser/);
    assert.match(roleWarningLine({ superuser: false, sameUserAsCore: true }), /is the user of the core database/);
});
