'use strict';

/**
 * stores/appDataDb.mts: when app data has a database of its own, the fence of a saved app test lets
 * that database through, readiness asks it, a paired transaction commits or rolls back with the
 * core one, and the cloud rule for model tables.
 */

const { test, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const appData = require('./appDataDb.mts');
const { runInTestWorld } = require('../utils/testWorld.mts');
const { isOwnEndpoint } = require('../utils/socketFence.mts');
const { rollback } = require('../utils/txRollback');

const CORE = 'postgresql://beeflow:pw@localhost:5432/beeflow_core';
const saved = { app: process.env.STUDIO_APP_DATABASE_URL, core: process.env.CORE_DATABASE_URL };
afterEach(() => {
    for (const [k, v] of [['STUDIO_APP_DATABASE_URL', saved.app], ['CORE_DATABASE_URL', saved.core]]) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    appData._setAppDataPoolForTests(null);
});
const servers = [];
after(() => { for (const s of servers) s.close(); });

/** A pool stand-in that records what it was sent. */
function recordingPool({ failQuery = false } = {}) {
    const sent = [];
    const client = { query: async (sql) => { sent.push(sql); return { rows: [] }; }, release: () => sent.push('release') };
    return {
        sent,
        query: async (sql) => { sent.push(sql); if (failQuery) throw new Error('connection refused'); return { rows: [{ ok: 1 }] }; },
        connect: async () => client,
    };
}

test('empty, or naming the core database, keeps app data in the core database', () => {
    const env = { CORE_DATABASE_URL: CORE };
    assert.equal(appData.isSeparate(env), false);
    assert.equal(appData.dataLocation(env), 'core');
    assert.equal(appData.isSeparate({ ...env, STUDIO_APP_DATABASE_URL: '  ' }), false);
    assert.equal(appData.isSeparate({ ...env, STUDIO_APP_DATABASE_URL: 'postgresql://other:pw@127.0.0.1/beeflow_core' }), false,
        'the same host, port and database under another user is still the core database');
    assert.equal(appData.isSeparate({ STUDIO_APP_DATABASE_URL: 'postgresql://beeflow:beeflow@localhost:5432/beeflow_core' }), false,
        'without CORE_DATABASE_URL the development default is the core database');
});

test('another database is separate, and an address that cannot be read counts as separate', () => {
    const env = { CORE_DATABASE_URL: CORE };
    assert.equal(appData.isSeparate({ ...env, STUDIO_APP_DATABASE_URL: 'postgresql://app:pw@localhost:5432/beeflow_app_data' }), true);
    assert.equal(appData.isSeparate({ ...env, STUDIO_APP_DATABASE_URL: 'postgresql://app:pw@appdb:5432/beeflow_core' }), true);
    assert.equal(appData.isSeparate({ ...env, STUDIO_APP_DATABASE_URL: 'not a url' }), true);
    assert.equal(appData.dataLocation({ ...env, STUDIO_APP_DATABASE_URL: 'postgresql://app:pw@appdb/x' }), 'app');
    assert.deepEqual(appData.databaseUsers({ ...env, STUDIO_APP_DATABASE_URL: 'postgresql://app:pw@appdb/x' }), { core: 'beeflow', app: 'app' });
});

test('a saved app test reaches the app database through the socket fence, and only when one is set', async () => {
    const seen = { n: 0 };
    const server = net.createServer((s) => { seen.n += 1; s.on('error', () => {}); s.end(); });
    servers.push(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const connect = () => new Promise((resolve) => {
        const socket = net.connect(port, '127.0.0.1');
        socket.once('connect', () => { socket.end(); resolve('connected'); });
        socket.once('error', (err) => resolve(err.code));
    });
    delete process.env.STUDIO_APP_DATABASE_URL;
    assert.equal(isOwnEndpoint('127.0.0.1', port), false);
    const refused = await runInTestWorld(connect);
    assert.notEqual(refused.ok && refused.value, 'connected', 'no app database set: the port is egress');

    process.env.CORE_DATABASE_URL = CORE;
    process.env.STUDIO_APP_DATABASE_URL = `postgresql://app:pw@127.0.0.1:${port}/beeflow_app_data`;
    assert.equal(isOwnEndpoint('localhost', port), true);
    const outcome = await runInTestWorld(connect);
    assert.equal(outcome.ok && outcome.value, 'connected');
    assert.deepEqual(outcome.refusals, []);
    assert.equal(seen.n, 1);
});

test('readiness asks the app database only when there is one, and keeps a failure for two seconds', async () => {
    delete process.env.STUDIO_APP_DATABASE_URL;
    assert.equal(await appData.appDatabaseReachable(), true);

    process.env.CORE_DATABASE_URL = CORE;
    process.env.STUDIO_APP_DATABASE_URL = 'postgresql://app:pw@appdb:5432/beeflow_app_data';
    const down = recordingPool({ failQuery: true });
    appData._setAppDataPoolForTests(down);
    let now = 1000;
    assert.equal(await appData.appDatabaseReachable(() => now), false);
    now += 1500;
    assert.equal(await appData.appDatabaseReachable(() => now), false);
    assert.equal(down.sent.length, 1, 'the failure is kept');
    const up = recordingPool();
    appData._setAppDataPoolForTests(up);
    assert.equal(await appData.appDatabaseReachable(() => now), true, 'a fresh pool is asked again');
});

test('a paired transaction commits, rolls back with the core transaction, and is no transaction without an app database', async () => {
    delete process.env.STUDIO_APP_DATABASE_URL;
    assert.equal(await appData.withAppDataTransaction(async (c) => c), null);

    const pool = recordingPool();
    appData._setAppDataPoolForTests(pool);
    assert.equal(await appData.withAppDataTransaction(async (c) => { await c.query('X'); return 1; }), 1);
    assert.deepEqual(pool.sent, ['BEGIN', 'X', 'COMMIT', 'release']);

    pool.sent.length = 0;
    const marker = rollback('nope');
    assert.equal(await appData.withAppDataTransaction(async () => marker), marker, 'the core transaction still sees its rollback marker');
    assert.deepEqual(pool.sent, ['BEGIN', 'ROLLBACK', 'release']);

    pool.sent.length = 0;
    await assert.rejects(appData.withAppDataTransaction(async () => { throw new Error('boom'); }), /boom/);
    assert.deepEqual(pool.sent, ['BEGIN', 'ROLLBACK', 'release']);
});

test('model tables in the cloud need the separate database with every app moved; a self-hosted server is free', () => {
    const separate = { CORE_DATABASE_URL: CORE, STUDIO_APP_DATABASE_URL: 'postgresql://app:pw@appdb/x' };
    assert.equal(appData.modelTablesAllowed({ cloud: true, moved: true }, { CORE_DATABASE_URL: CORE }), false);
    assert.equal(appData.modelTablesAllowed({ cloud: true, moved: false }, separate), false);
    assert.equal(appData.modelTablesAllowed({ cloud: true, moved: true }, separate), true);
    assert.equal(appData.modelTablesAllowed({ moved: false }, { DEPLOYMENT_MODE: 'self-hosted' }), true);
    assert.equal(appData.modelTablesAllowed({ moved: false }, {}), false, 'DEPLOYMENT_MODE defaults to the cloud');
});
