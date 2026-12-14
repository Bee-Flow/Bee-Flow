'use strict';

/**
 * The owner's routes of database and push sources (routes/studioWarehouse.mts, appStudio/warehouse/
 * databaseApi.mts): connecting a database, browsing it, making the inbox of a push source. Owner
 * only, a body schema on each, nothing of a secret in an answer, and the sentence of ours when a
 * read is refused.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioWarehouseDatabase.test.js
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const h = require('../testUtils/routeHarness');
const { warehouseRouter } = require('./studioWarehouse.mts');
const { DatabaseReadError } = require('../core/sourceDatabases/postgresSourceClient.mts');

const OWNER = { id: 'owner-1', organizationId: 'org-1', role: 'user' };
const OTHER = { id: 'someone-else', organizationId: 'org-1', role: 'user' };
const app = { id: 'app-1', userId: OWNER.id, organizationId: 'org-1' };
const PASSWORD = 'sekret-pw-123';
const state = { audits: [], created: [], off: false };

const databaseDeps = {
    availability: async () => (state.off ? { ok: false, code: 'warehouse_off', message: 'Off.' } : { ok: true, tier: 'managed', consent: null }),
    list: async (owner) => [{ id: 'c1', label: 'Orders db', engine: 'postgres', server: 'db.example.test', database: 'orders', owner }],
    test: async (input) => {
        if (input.host === 'bad host') return { error: 'Invalid address.' };
        if (input.host === 'offline.example.test') throw new DatabaseReadError('connect_failed', 'Database unavailable.');
        return { relations: 3, limited: false };
    },
    create: async (owner, input) => {
        state.created.push({ owner, input });
        return input.host === 'bad host' ? { error: 'The server is a host name or an IP address, without a scheme or a path.' } : { id: 'c2', label: String(input.label || 'x'), engine: 'postgres', server: input.host, database: input.database };
    },
    browse: async (owner, input) => {
        if (input.connection === 'refused') throw new DatabaseReadError('host_refused', 'This address is one of Bee Flow\'s own servers, which is never a source.');
        return input.relation ? { columns: [{ name: 'id', type: 'integer' }] } : { relations: [{ schema: 'public', name: 'orders', view: false }] };
    },
    audit: async (event, target, user, details) => { state.audits.push([event, target.id, user, details]); },
    issue: async (a, sourceId) => (sourceId === 'src_push' ? { path: '/api/studio-warehouse-inbox/inb_1', secret: 'bfi_secret' } : { problem: 'source_not_found' }),
};
const router = warehouseRouter({ gates: [], deps: { getApp: async (id) => (id === app.id ? app : null), service: require('../appStudio/warehouse/warehouseService.mts'), databaseDeps } });
const api = h.serve('/api/studio-apps', router, { user: OWNER });
after(async () => { await api.close(); });

const call = (method, tail, body, user = OWNER) => api.call(method, `/api/studio-apps/app-1/warehouse/${tail}`, { body, user });
const CONNECTION = { label: 'Orders db', host: 'db.example.test', database: 'orders', user: 'reader', password: PASSWORD };

test('someone other than the owner gets the app\'s 404 on each of the routes, and nothing is saved or issued', async () => {
    for (const [method, tail, body] of [['GET', 'databases/connections'], ['POST', 'databases/connections', CONNECTION], ['POST', 'databases/test', CONNECTION], ['POST', 'databases/browse', { engine: 'postgres', connection: 'c1' }], ['POST', 'sources/src_push/inbox', {}]]) {
        const r = await call(method, tail, body, OTHER);
        assert.deepEqual([r.status, r.body.error], [404, 'App not found'], `${method} ${tail}`);
    }
    assert.deepEqual(state.created, []);
});

test('a connection is saved by its owner and answers no secret; the audit says the connection and the engine, never the address or the password', async () => {
    const r = await call('POST', 'databases/connections', CONNECTION);
    assert.equal(r.status, 201);
    assert.deepEqual(Object.keys(r.body).sort(), ['database', 'engine', 'id', 'label', 'server']);
    assert.ok(!JSON.stringify(r.body).includes(PASSWORD));
    assert.deepEqual(state.audits.pop(), ['studio_wh_connection_saved', 'app-1', 'owner-1', { connectionId: 'c2', engine: 'postgres' }]);
    assert.ok(!JSON.stringify(state.audits).includes(PASSWORD));
    const bad = await call('POST', 'databases/connections', { ...CONNECTION, host: 'bad host' });
    assert.deepEqual([bad.status, bad.body.code], [422, 'connection_invalid']);
    assert.ok(!JSON.stringify(bad.body).includes(PASSWORD));
    const list = await call('GET', 'databases/connections');
    assert.equal(list.body.connections[0].label, 'Orders db');
});

test('the body of each route has its schema: unknown keys, a missing password and an engine that is not supported are 400', async () => {
    for (const body of [{ ...CONNECTION, password: '' }, { ...CONNECTION, extra: 1 }, { ...CONNECTION, sslmode: 'maybe' }, { ...CONNECTION, port: 99999 }, {}]) {
        assert.equal((await call('POST', 'databases/connections', body)).status, 400, JSON.stringify(Object.keys(body)));
    }
    assert.equal((await call('POST', 'databases/browse', { engine: 'mysql' })).status, 400);
    assert.equal((await call('POST', 'databases/browse', { engine: 'postgres', sql: 'SELECT 1' })).status, 400, 'there is no free query');
    assert.equal((await call('POST', 'sources/src_push/inbox', { secret: 'mine' })).status, 400, 'the secret is made by the server');
});

test('browsing lists the tables and views, or the columns of one; a refused host is a 422 with a sentence of ours', async () => {
    assert.deepEqual((await call('POST', 'databases/browse', { engine: 'postgres', connection: 'c1' })).body, { relations: [{ schema: 'public', name: 'orders', view: false }] });
    assert.deepEqual((await call('POST', 'databases/browse', { engine: 'postgres', connection: 'c1', relation: 'orders' })).body, { columns: [{ name: 'id', type: 'integer' }] });
    const refused = await call('POST', 'databases/browse', { engine: 'postgres', connection: 'refused' });
    assert.equal(refused.status, 422);
    assert.equal(refused.body.code, 'source_read_failed');
    assert.equal(refused.body.details.problem.reason, 'database_server');
    assert.equal(refused.body.details.problem.key, 'studio_warehouse.problem.database_server');
});

test('making the inbox answers the address and the secret once; an unknown source is the 404 of a source', async () => {
    const made = await call('POST', 'sources/src_push/inbox', {});
    assert.deepEqual([made.status, made.body], [200, { path: '/api/studio-warehouse-inbox/inb_1', secret: 'bfi_secret' }]);
    const missing = await call('POST', 'sources/src_other/inbox', {});
    assert.deepEqual([missing.status, missing.body.code], [404, 'source_not_found']);
});

test('with the warehouse off for the organisation every one of them is refused like the rest of the warehouse', async () => {
    state.off = true;
    try {
        for (const [method, tail, body] of [['GET', 'databases/connections'], ['POST', 'databases/connections', CONNECTION], ['POST', 'databases/test', CONNECTION], ['POST', 'databases/browse', { engine: 'postgres' }], ['POST', 'sources/src_push/inbox', {}]]) {
            const r = await call(method, tail, body);
            assert.deepEqual([r.status, r.body.code], [409, 'warehouse_off'], `${method} ${tail}`);
        }
    } finally {
        state.off = false;
    }
});

test('checking an unsaved account is owner-only, read-only and uses safe errors', async () => {
    const before = [state.created.length, state.audits.length];
    const request = (patch) => call('POST', 'databases/test', { ...CONNECTION, ...patch });
    const check = await request({ engine: 'postgres' });
    assert.equal(check.status, 200);
    assert.deepEqual(check.body, { relations: 3, limited: false });
    assert.equal((await request({ engine: 'firebird', charset: 'UTF8' })).status, 200);
    assert.equal((await request({ sql: 'SELECT 1' })).status, 400);
    assert.equal((await request({ engine: 'unknown' })).status, 400);
    assert.equal((await request({ host: 'bad host' })).status, 422);
    const failed = await request({ host: 'offline.example.test' });
    assert.equal(failed.status, 422);
    assert.ok(!JSON.stringify(failed.body).includes(CONNECTION.password));
    assert.deepEqual([state.created.length, state.audits.length], before);
});
