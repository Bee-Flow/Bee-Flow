'use strict';

/**
 * The host of a database source is the server's (databasePin.mts): a save writes it from the
 * owner's saved connection for both engines and replaces what a client sent, the confirmation keeps
 * it per source (sourceState.mts), a load stops with `connection_moved` when the connection now
 * points elsewhere (databaseSource.mts), and the sentence of the confirmation names it
 * (sourceOrigin.mts). The save runs through the real data model store on PGlite.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/databasePin.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { pinDatabaseHosts, _setPinDepsForTests, sameHost } = require('./databasePin.mts');
const { databaseSourceReader } = require('./databaseSource.mts');
const { whereItReads, originOf } = require('./sourceOrigin.mts');
const { makeSourceStates, resetConfirmationsIn } = require('./sourceState.mts');
const { confirmSources } = require('./warehouseService.mts');
const { DatabaseReadError } = require('../../core/sourceDatabases/postgresSourceClient.mts');
const { WAREHOUSE_CORE_DDL } = require('../../stores/studioAppData/warehouseSchema.mts');
const { usePglitePool } = require('../../testUtils/pglitePool');
const { pgliteModelGuard } = require('../../testUtils/pgliteModelGuard');

const OWNER = 'owner-pin';
const CONN = '11111111-2222-3333-4444-555555555555';
const GONE = '99999999-2222-3333-4444-555555555555';
const APP = { id: 'pin1', userId: OWNER, organizationId: null };
const HOSTS = { postgresHost: async (owner, id) => (owner === OWNER && id === CONN ? 'db.example.test' : null), firebirdHost: async (owner) => (owner === OWNER ? 'fb.example.test' : null) };

const raw = (n) => ({ id: `tbl_pin00${n}`, key: `orders${n}_raw`, name: `Orders ${n}`, layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} }, fields: [{ id: `fld_pin${n}k`, key: 'ext_id', name: 'Key', type: 'text' }] });
const dbSource = (n, database) => ({ id: `conn_pin00${n}`, name: `Orders ${n}`, kind: 'database', database, load: { target: `tbl_pin00${n}`, strategy: 'full', key: ['ext_id'] } });
const PG_DB = { engine: 'postgres', connection: CONN, relation: 'orders', columns: ['ext_id'] };
const FB_DB = { engine: 'firebird', relation: 'ORDERS', columns: ['ext_id'] };

test('a save writes the host of each database source from the saved connection, for both engines, and replaces a host a client sent', async () => {
    const model = { tables: [raw(1), raw(2), raw(3)], connectors: [
        dbSource(1, { ...PG_DB, server: 'elsewhere.example.test' }),
        dbSource(2, { ...FB_DB, server: 'elsewhere.example.test' }),
        dbSource(3, { ...PG_DB, connection: GONE, server: 'elsewhere.example.test' }),
        { id: 'conn_rest', kind: 'rest', url: 'https://api.example.test/x', load: { target: 'tbl_pin001', strategy: 'full', key: ['ext_id'] } },
    ] };
    const pinned = await pinDatabaseHosts(OWNER, model, HOSTS);
    assert.deepEqual(pinned.connectors.map((c) => c.database?.server ?? null), ['db.example.test', 'fb.example.test', null, null]);
    assert.equal(pinned.connectors[3], model.connectors[3], 'another kind of source is left as it is');
    assert.equal(await pinDatabaseHosts(OWNER, { tables: [] }, HOSTS).then((m) => m.connectors), undefined, 'a model without a database source is the same model');
    assert.ok(sameHost('DB.example.test.', 'db.example.test'));
    assert.ok(!sameHost('', ''));
});

test('the store\'s save pins the host whatever the caller sent', async () => {
    const kit = pgliteModelGuard();
    _setPinDepsForTests(HOSTS);
    try {
        await kit.init();
        const first = { modelVersion: 2, tables: [raw(1), raw(2)], connectors: [dbSource(1, PG_DB), dbSource(2, FB_DB)] };
        await kit.app(APP.id, OWNER, first);
        const next = { ...first, connectors: [dbSource(1, { ...PG_DB, server: 'elsewhere.example.test' }), dbSource(2, { ...FB_DB, server: 'elsewhere.example.test' })] };
        const out = await kit.save(APP.id, OWNER, next, { expectedVersion: 1 });
        assert.equal(out.ok, true, JSON.stringify(out));
        const { rows } = await kit.query('SELECT model FROM studio_app_data_meta WHERE app_id = $1', [APP.id]);
        assert.deepEqual(rows[0].model.connectors.map((c) => c.database.server), ['db.example.test', 'fb.example.test']);
    } finally {
        _setPinDepsForTests(null);
        await kit.close();
    }
});

const { pg, close } = usePglitePool();
const run = (sql, params) => pg.query(sql, params);
const states = makeSourceStates(run);
before(async () => {
    await pg.exec('CREATE TABLE IF NOT EXISTS studio_apps (id TEXT PRIMARY KEY, user_id TEXT, organization_id TEXT)');
    await pg.query('INSERT INTO studio_apps VALUES ($1, $2, NULL)', [APP.id, OWNER]);
    for (const sql of WAREHOUSE_CORE_DDL) await pg.exec(sql);
});
after(close);

test('a confirmation keeps the host of each database source; a changed connection takes it away with the confirmation', async () => {
    const model = { tables: [raw(1), raw(2)], connectors: [dbSource(1, { ...PG_DB, server: 'db.example.test' }), { id: 'conn_rest', kind: 'rest', url: 'https://api.example.test/x', load: { target: 'tbl_pin002', strategy: 'full', key: ['ext_id'] } }] };
    const deps = { getModel: async () => model, states, audit: async () => {} };
    await confirmSources(APP, undefined, deps);
    let got = await states.statesOf(APP.id);
    assert.equal(got.get('conn_pin001').confirmedHost, 'db.example.test');
    assert.equal(got.get('conn_rest').confirmedHost, null);
    await resetConfirmationsIn(run, APP.id, ['conn_pin001']);
    got = await states.statesOf(APP.id);
    assert.deepEqual([got.get('conn_pin001').confirmedOwner, got.get('conn_pin001').confirmedHost], [null, null]);
});

test('a load reads only at the host the source was confirmed with: a moved connection, or none confirmed, stops it with connection_moved', async () => {
    const world = { pgHost: 'db.example.test', fbHost: 'fb.example.test', confirmed: 'db.example.test' };
    const reads = [];
    const deps = {
        postgresCreds: async () => ({ host: world.pgHost, port: 5432, database: 'd', user: 'u', password: 'p', sslmode: 'require' }),
        firebirdCreds: async () => ({ host: world.fbHost, port: 3050, database: '/db.fdb', user: 'u', password: 'p' }),
        postgres: async () => { reads.push('pg'); return { rows: [{ ext_id: 'a' }], truncated: false }; },
        firebird: async () => { reads.push('fb'); return { rows: [{ ext_id: 'a' }], truncated: false }; },
        confirmedHost: async () => world.confirmed,
    };
    const load = { target: 'tbl_pin001', strategy: 'full', key: ['ext_id'] };
    const moved = (e) => e instanceof DatabaseReadError && e.code === 'connection_moved';
    const pgLoad = databaseSourceReader(dbSource(1, PG_DB), APP, load, deps, { forLoad: true });
    assert.equal((await pgLoad(null, null)).rows.length, 1);
    world.pgHost = 'other.example.test';
    await assert.rejects(() => pgLoad(null, null), moved, 'the connection now points at another host');
    world.pgHost = 'db.example.test';
    world.confirmed = null;
    await assert.rejects(() => pgLoad(null, null), moved, 'nothing confirmed to compare with');
    world.confirmed = 'fb.example.test';
    const fbLoad = databaseSourceReader(dbSource(2, FB_DB), APP, load, deps, { forLoad: true });
    assert.equal((await fbLoad(null, null)).rows.length, 1);
    world.fbHost = 'other.example.test';
    await assert.rejects(() => fbLoad(null, null), moved, 'a Firebird source stops the same way');
    // An inspection or a trial of the owner reads where the connection points when the model names no host yet.
    assert.equal((await databaseSourceReader(dbSource(1, PG_DB), APP, load, deps)(null, null)).rows.length, 1);
    assert.deepEqual(reads, ['pg', 'fb', 'pg']);
});

test('the sentence of the confirmation and the Sources tab name the host of a database source', () => {
    const pinned = dbSource(1, { ...PG_DB, server: 'db.example.test' });
    assert.match(whereItReads('database', pinned), /"orders" of your PostgreSQL database on the server "db\.example\.test"/);
    assert.equal(originOf(pinned).host, 'db.example.test');
    assert.match(whereItReads('database', dbSource(2, { ...FB_DB, server: 'fb.example.test' })), /Firebird database on the server "fb\.example\.test"/);
    assert.match(whereItReads('database', dbSource(1, PG_DB)), /a server not known yet/);
});
