'use strict';

/**
 * The table profile store (tableProfiles.mts) against a real Postgres (@electric-sql/pglite):
 * one profile per app table, replaced by a newer one, gone with its app.
 *
 * Run: cd server && node --test stores/studioAppData/tableProfiles.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { makeTableProfileStore, TABLE_PROFILES_DDL } = require('./tableProfiles.mts');

const { pg, close } = usePglitePool();

before(async () => {
    await pg.exec("CREATE TABLE studio_apps (id TEXT PRIMARY KEY); INSERT INTO studio_apps (id) VALUES ('app-1'), ('app-2')");
    for (const sql of TABLE_PROFILES_DDL) await pg.exec(sql);
    for (const sql of TABLE_PROFILES_DDL) await pg.exec(sql); // running the schema again changes nothing
});
after(close);

const db = { query: (sql, params) => pg.query(sql, params) };
const PROFILE = { rows: 3, computedAt: '2026-12-08T10:00:00.000Z', columns: { kind: { fill: 1, filled: 3, distinct: 2, top: [{ value: 'city', count: 2 }], complete: true } } };

test('a profile is kept per table with what it was computed from, and a newer one replaces it', async () => {
    const store = makeTableProfileStore(db);
    assert.equal(await store.get('app-1', 'tbl_a'), null);
    await store.put('app-1', 'tbl_a', { profile: PROFILE, dataVersion: 4, modelSig: 'abc' });
    let got = await store.get('app-1', 'tbl_a');
    assert.deepEqual([got.profile, got.dataVersion, got.modelSig], [PROFILE, 4, 'abc']);
    assert.match(got.computedAt, /^\d{4}-\d\d-\d\dT/);
    await store.put('app-1', 'tbl_a', { profile: { ...PROFILE, rows: 9 }, dataVersion: 5, modelSig: 'abd' });
    got = await store.get('app-1', 'tbl_a');
    assert.deepEqual([got.profile.rows, got.dataVersion, got.modelSig], [9, 5, 'abd']);
    assert.equal(await store.get('app-2', 'tbl_a'), null, 'another app has its own');
});

test('the profiles go with their app', async () => {
    const store = makeTableProfileStore(db);
    await store.put('app-2', 'tbl_b', { profile: PROFILE, dataVersion: 1, modelSig: 'x' });
    await pg.query("DELETE FROM studio_apps WHERE id = 'app-2'");
    assert.equal(await store.get('app-2', 'tbl_b'), null);
});
