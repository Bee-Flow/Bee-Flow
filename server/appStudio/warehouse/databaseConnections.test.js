'use strict';

const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = randomBytes(32).toString('hex');
process.env.INTEGRATION_CONNECTIONS_BACKFILL = '0';

const { usePglitePool } = require('../../testUtils/pglitePool');
const { ladderPglite } = require('../../testUtils/pgliteTemplate');
const { pg, close } = usePglitePool(ladderPglite());
const store = require('../../stores/integrationConnectionStore');
const { testConnection, createDatabaseConnection, listDatabaseConnections, firebirdCredsOf, postgresCredsOf, browseDatabase } = require('./databaseConnections.mts');
const { pinDatabaseHosts } = require('./databasePin.mts');
const { databaseSourceReader } = require('./databaseSource.mts');
const { connectionRefusal } = require('./sourceTools.mts');
require('../../integrations/firebirdSourcePort.mts');
const owner = { userId: 'owner-studio', orgId: null };
const account = (engine, label) => ({ engine, label, host: 'reporting.example.test', database: 'stock', user: 'reporting', password: randomBytes(16).toString('hex') });
before(async () => {
    await store.initDB();
    await pg.exec('DELETE FROM connection_grants; DELETE FROM integration_connections');
});
after(close);

test('the catalogue check uses only fixed read queries and returns no names or sign-in data', async () => {
    const checked = [];
    const read = async (c, sql, args, { maxRows }) => {
        checked.push([c.port, sql.includes('information_schema.tables') || sql.includes('RDB$RELATIONS'), args.length, maxRows]);
        return { rows: [{ name: 'sensitive' }], truncated: false };
    };
    const deps = { postgres: read, firebird: read };
    for (const engine of ['firebird', 'postgres']) {
        const c = account(engine, 'Trial');
        assert.deepEqual(await testConnection(c, deps), { relations: 1, limited: false });
        assert.ok((await testConnection({ ...c, host: 'bad host' }, deps)).error);
    }
    assert.ok((await testConnection({ ...account('firebird', 'Bad'), charset: 'bad name' }, deps)).error);
    assert.deepEqual(checked, [[3050, true, 0, 2000], [5432, true, 0, 2000]]);
    assert.equal((await store.listConnectionsForUser(owner.userId)).length, 0);
});

test('named firebird and postgres accounts are sealed, owner-only, engine-specific and independent', async () => {
    const first = account('firebird', 'Stock');
    const a = await createDatabaseConnection(owner, first);
    const b = await createDatabaseConnection(owner, { ...account('firebird', 'Orders'), host: 'orders.example.test' });
    const sql = await createDatabaseConnection(owner, account('postgres', 'Billing'));
    const list = await listDatabaseConnections(owner.userId);
    assert.equal(list.length, 3);
    assert.equal(JSON.stringify(list).includes(first.password), false);
    assert.ok(list.every((c) => !('password' in c) && !('user' in c)));
    assert.equal(a.database, null);
    assert.equal((await firebirdCredsOf(owner.userId, a.id)).password === first.password, true);
    assert.equal((await firebirdCredsOf(owner.userId, b.id)).host, 'orders.example.test');
    assert.equal(await firebirdCredsOf('other', a.id), null);
    assert.equal(await firebirdCredsOf(owner.userId, sql.id), null);
    assert.equal(await postgresCredsOf(owner.userId, a.id), null);
    const db = { engine: 'firebird', connection: b.id, relation: 'ORDERS', columns: ['ID'] };
    const connector = { id: 'named', kind: 'database', database: db };
    const model = { connectors: [connector] };
    const pin = async (user) => (await pinDatabaseHosts(user, model)).connectors[0].database.server;
    assert.equal(await pin(owner.userId), 'orders.example.test');
    assert.equal(await pin('other'), undefined);
    const deps = { databaseConnections: listDatabaseConnections };
    assert.equal(await connectionRefusal(owner, connector, deps), null);
    assert.ok(await connectionRefusal(owner, { ...connector, database: { ...db, connection: sql.id } }, deps));
    assert.ok(await connectionRefusal(owner, { ...connector, database: { engine: 'firebird' } }, deps));
    const read = { firebirdCreds: firebirdCredsOf, firebird: async (creds) => {
        assert.equal(creds.host, 'orders.example.test');
        return { rows: [{ NAME: 'ORDERS' }], truncated: false };
    } };
    assert.equal((await browseDatabase(owner.userId, { engine: 'firebird', connection: b.id }, read)).relations[0].name, 'ORDERS');
    await pg.query('UPDATE integration_connections SET status = $1 WHERE id = $2', ['revoked', b.id]);
    assert.equal(await pin(owner.userId), undefined);
    assert.ok(await connectionRefusal(owner, connector, deps));
    assert.equal(await firebirdCredsOf(owner.userId, b.id), null);
    await assert.rejects(browseDatabase(owner.userId, db, read), { code: 'connection_unavailable' });
    assert.ok(await firebirdCredsOf(owner.userId, a.id));
});

test('a reader forwards the chosen id and never switches to a personal account when it was revoked', async () => {
    const database = { engine: 'firebird', connection: 'missing', relation: 'ORDERS', columns: ['ID'] };
    const asked = [];
    const read = { firebirdCreds: async (user, id) => { asked.push([user, id]); return null; } };
    const reader = databaseSourceReader({ id: 'orders', database }, owner, { key: ['source_id'] }, read);
    await assert.rejects(async () => reader(null, null), { code: 'connection_unavailable' });
    assert.deepEqual(asked, [[owner.userId, 'missing']]);
});
