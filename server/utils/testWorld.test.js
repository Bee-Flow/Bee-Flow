'use strict';

/**
 * The world a saved app test runs in: a bare connection, a UDP packet and a DNS question are
 * refused at the socket; the database and Redis are not; the outbound doors refuse at the source
 * with the code the test reports. Everything listens on 127.0.0.1 and nothing leaves the machine:
 * the "outside" here is a local listener the fence must keep the test away from.
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const tls = require('node:tls');
const dgram = require('node:dgram');
const dns = require('node:dns');

const { runInTestWorld, refuseInTestWorld, inTestWorld, OUTBOUND_REFUSED, OutboundRefusedError, hostOf } = require('./testWorld.mts');
const { FENCE_ERROR_CODE, allowedEndpoints, allowOwnEndpoint, isOwnEndpoint } = require('./socketFence.mts');

/** @type {net.Server[]} */
const servers = [];
after(() => { for (const s of servers) s.close(); });

/** A TCP listener on 127.0.0.1 that counts its connections. */
async function listener(onData = /** @type {(socket: net.Socket, chunk: Buffer) => void} */ (() => {})) {
    const seen = { connections: 0 };
    const server = net.createServer((socket) => {
        seen.connections += 1;
        socket.on('data', (chunk) => onData(socket, chunk));
        socket.on('error', () => {});
    });
    servers.push(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const port = /** @type {net.AddressInfo} */ (server.address()).port;
    return { port, seen };
}

/** Connect and resolve 'connected' or the error code. */
function tryConnect(/** @type {number} */ port, host = '127.0.0.1') {
    return new Promise((resolve) => {
        const socket = net.connect(port, host);
        socket.once('connect', () => { socket.end(); resolve('connected'); });
        socket.once('error', (/** @type {NodeJS.ErrnoException} */ err) => resolve(err.code));
    });
}

/** Enough of the database wire protocol for one simple query: trust auth, then empty results. */
function fakeDatabase(/** @type {net.Socket} */ socket, /** @type {Buffer} */ chunk) {
    const ready = Buffer.from([0x5a, 0, 0, 0, 5, 0x49]); // ReadyForQuery, idle
    if (chunk[0] === 0x51) { // Query
        const tag = Buffer.from('SELECT 0\0');
        const complete = Buffer.alloc(5);
        complete[0] = 0x43;
        complete.writeInt32BE(4 + tag.length, 1);
        socket.write(Buffer.concat([complete, tag, ready]));
    } else if (chunk[0] === 0x58) { // Terminate
        socket.end();
    } else { // the startup message
        socket.write(Buffer.concat([Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0]), ready])); // AuthenticationOk
    }
}

function withEnv(/** @type {Record<string, string | undefined>} */ vars, /** @type {() => Promise<void>} */ fn) {
    const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    return fn().finally(() => {
        for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    });
}

test('outside a test world nothing is fenced and nothing is refused', async () => {
    const outside = await listener();
    assert.equal(inTestWorld(), false);
    assert.doesNotThrow(() => refuseInTestWorld('mail'));
    assert.equal(await tryConnect(outside.port), 'connected');
});

test('a bare net.connect inside a test world is refused at the socket and never arrives', async () => {
    const outside = await listener();
    const outcome = await runInTestWorld(async () => {
        assert.equal(inTestWorld(), true);
        return tryConnect(outside.port);
    });
    assert.equal(outcome.ok && outcome.value, FENCE_ERROR_CODE);
    assert.equal(outside.seen.connections, 0);
    assert.deepEqual(outcome.refusals, [{ via: 'socket', host: '127.0.0.1' }]);
    // And after the world, the same connection goes through again.
    assert.equal(await tryConnect(outside.port), 'connected');
});

test('tls, a UDP packet and a DNS question are refused too; a lookup of this machine is not', async () => {
    const outside = await listener();
    const outcome = await runInTestWorld(async () => {
        const tlsCode = await new Promise((resolve) => {
            const socket = tls.connect({ port: outside.port, host: '127.0.0.1', rejectUnauthorized: false });
            socket.once('error', (/** @type {NodeJS.ErrnoException} */ err) => resolve(err.code));
            socket.once('secureConnect', () => { socket.end(); resolve('connected'); });
        });
        const udp = dgram.createSocket('udp4');
        const udpCode = await new Promise((resolve) => udp.send('x', 53, '192.0.2.1', (err) => resolve(err && /** @type {NodeJS.ErrnoException} */ (err).code)));
        udp.close();
        const dnsCode = await new Promise((resolve) => dns.lookup('outside.example', (err) => resolve(err && err.code)));
        const txtCode = await dns.promises.resolveTxt('outside.example').then(() => 'answered', (err) => err.code);
        const local = await dns.promises.lookup('localhost').then(() => 'answered', (err) => err.code);
        return { tlsCode, udpCode, dnsCode, txtCode, local };
    });
    assert.ok(outcome.ok);
    assert.deepEqual(outcome.ok && outcome.value, { tlsCode: FENCE_ERROR_CODE, udpCode: FENCE_ERROR_CODE, dnsCode: FENCE_ERROR_CODE, txtCode: FENCE_ERROR_CODE, local: 'answered' });
    assert.equal(outside.seen.connections, 0);
    assert.deepEqual(outcome.refusals.map((r) => r.via), ['socket', 'udp', 'dns', 'dns']);
});

test('fetch inside a test world never reaches the listener', async () => {
    const outside = await listener();
    const outcome = await runInTestWorld(() => fetch(`http://127.0.0.1:${outside.port}/`).then(() => 'answered'));
    assert.equal(outcome.ok, false);
    assert.equal(outside.seen.connections, 0);
    assert.deepEqual(outcome.refusals, [{ via: 'socket', host: '127.0.0.1' }]);
});

test('a database query and a Redis call inside a test world go through', async () => {
    const database = await listener(fakeDatabase);
    const redisSeen = { commands: 0 };
    // One reply per command in the chunk: the client sends its own hello commands before PING.
    const redis = await listener((socket, chunk) => {
        const lines = chunk.toString().split('\r\n');
        for (let i = 0; i < lines.length; i += 1) {
            if (!lines[i].startsWith('*')) continue;
            const command = String(lines[i + 2] || '').toUpperCase();
            if (command === 'PING') redisSeen.commands += 1;
            socket.write(command === 'PING' ? '+PONG\r\n' : '+OK\r\n');
        }
    });
    await withEnv({
        CORE_DATABASE_URL: `postgresql://tester@127.0.0.1:${database.port}/fake`,
        REDIS_URL: `redis://127.0.0.1:${redis.port}`,
    }, async () => {
        const { Client } = require('pg');
        const Redis = require('ioredis');
        const outcome = await runInTestWorld(async () => {
            const client = new Client({ connectionString: process.env.CORE_DATABASE_URL });
            await client.connect();
            const rows = (await client.query('SELECT 1')).rows;
            await client.end();
            const r = new Redis(String(process.env.REDIS_URL), { lazyConnect: true, enableReadyCheck: false, maxRetriesPerRequest: 0, retryStrategy: () => null });
            const pong = await r.ping();
            r.disconnect();
            return { rows, pong };
        });
        assert.deepEqual(outcome.refusals, []);
        assert.ok(outcome.ok, outcome.ok ? '' : String(/** @type {any} */ (outcome).error));
        assert.deepEqual(outcome.value, { rows: [], pong: 'PONG' });
    });
    assert.equal(database.seen.connections, 1);
    assert.equal(redisSeen.commands, 1);
});

test('the reachable endpoints come from the env, with the default database', () => {
    assert.deepEqual(
        allowedEndpoints({ REDIS_URL: 'redis://cache:6380', BROWSER_WS_ENDPOINT: 'ws://browser:3000/x' }),
        [{ host: 'localhost', port: 5432 }, { host: 'cache', port: 6380 }, { host: 'browser', port: 3000 }],
    );
    assert.deepEqual(allowedEndpoints({ CORE_DATABASE_URL: 'postgresql://db/x', REDIS_URL: 'not a url' }), [{ host: 'db', port: 5432 }]);
});

test('a provider call, a mail and an automation inside a test world are refused at the source, with the code', async () => {
    const { getAdapter } = require('../core/providers');
    const { sendEmailStep } = require('../appStudio/actionExecutor/emailStep');
    const { runAutomationStep } = require('../appStudio/actionExecutor/automationBridge');
    const { requestApprovalStep } = require('../appStudio/actionExecutor/approvalStep');
    const { safeFetch } = require('./ssrfGuard');
    const { fetchFixedEndpoint } = require('./fixedEndpointFetch.mts');
    const { nextcloudFetch } = require('./nextcloudTarget');
    const app = { id: 'app_x', org_id: 'org_x' };
    /** @type {Array<[string, () => unknown]>} */
    const doors = [
        ['provider', () => getAdapter('openai', 'https://models.example/v1')],
        ['mail', () => sendEmailStep(app, { tables: [] }, { kind: 'send_email' }, {})],
        ['automation', () => runAutomationStep(app, { kind: 'run_automation', automationId: 'aut_x' }, {})],
        ['approval', () => requestApprovalStep(app, { tables: [] }, { kind: 'request_approval' }, {})],
        ['fetch', () => safeFetch('https://outside.example/')],
        ['fetch', () => fetchFixedEndpoint('http://sidecar.internal:9000/')],
        ['nextcloud', () => nextcloudFetch('https://cloud.example/remote.php')],
    ];
    for (const [via, call] of doors) {
        const outcome = await runInTestWorld(async () => call());
        assert.equal(outcome.ok, false, via);
        const error = /** @type {any} */ (outcome).error;
        assert.ok(error instanceof OutboundRefusedError, `${via}: ${error}`);
        assert.equal(error.code, OUTBOUND_REFUSED);
        assert.equal(outcome.refusals[0].via, via);
    }
    // Outside a world the factory answers as before.
    assert.ok(getAdapter('openai'));
});

test('a refusal a step swallows is still on the outcome', async () => {
    const outcome = await runInTestWorld(async () => {
        try { refuseInTestWorld('provider', 'models.example'); } catch { /* a step that hides the error */ }
        return 'looked fine';
    });
    assert.deepEqual(outcome, { ok: true, value: 'looked fine', refusals: [{ via: 'provider', host: 'models.example' }], refusedMore: 0 });
});

test('hostOf names the host and nothing else', () => {
    assert.equal(hostOf('https://api.example:8443/path?q=1'), 'api.example');
    assert.equal(hostOf(''), null);
    assert.equal(hostOf('no url'), null);
});

test('the object store is one of Bee Flow\'s own endpoints: a storage request inside a test world goes through', async () => {
    assert.deepEqual(
        allowedEndpoints({ CORE_DATABASE_URL: 'postgresql://db/x', RUSTFS_ENDPOINT: 'http://rustfs:9000' }),
        [{ host: 'db', port: 5432 }, { host: 'rustfs', port: 9000 }],
    );
    const http = require('node:http');
    const store = http.createServer((_req, res) => { res.end('stored file'); });
    await new Promise((resolve) => store.listen(0, '127.0.0.1', () => resolve(undefined)));
    const { port } = /** @type {net.AddressInfo} */ (store.address());
    try {
        await withEnv({ RUSTFS_ENDPOINT: `http://127.0.0.1:${port}` }, async () => {
            const outcome = await runInTestWorld(() => new Promise((resolve, reject) => {
                http.get({ host: '127.0.0.1', port, path: '/beeflow-media/a.txt', agent: false }, (res) => {
                    let body = '';
                    res.on('data', (c) => { body += c; });
                    res.on('end', () => resolve(body));
                }).on('error', reject);
            }));
            assert.deepEqual(outcome.refusals, []);
            assert.equal(outcome.ok && outcome.value, 'stored file');
        });
    } finally {
        store.closeAllConnections();
        store.close();
    }
});

test('a module adds one of Bee Flow\'s own endpoints with allowOwnEndpoint, and takes it off again', async () => {
    const own = await listener();
    const url = `tcp://127.0.0.1:${own.port}`;
    assert.equal(isOwnEndpoint('127.0.0.1', own.port), false);
    const remove = allowOwnEndpoint(() => url);
    try {
        assert.ok(allowedEndpoints({}).some((e) => e.port === own.port), 'listed after the env endpoints');
        assert.equal(isOwnEndpoint('localhost', own.port), true, 'loopback names are one host');
        assert.equal(isOwnEndpoint('127.0.0.1', own.port + 1), false, 'another port is not');
        const outcome = await runInTestWorld(() => tryConnect(own.port));
        assert.equal(outcome.ok && outcome.value, 'connected');
        assert.deepEqual(outcome.refusals, []);
    } finally {
        remove();
    }
    const after = await runInTestWorld(() => tryConnect(own.port));
    assert.equal(after.ok && after.value, FENCE_ERROR_CODE);
    assert.equal(own.seen.connections, 1);
    const throwing = allowOwnEndpoint(() => { throw new Error('not configured'); });
    try {
        assert.doesNotThrow(() => allowedEndpoints({}), 'a reader that throws counts as no endpoint');
    } finally {
        throwing();
    }
});

test('an allowed connection opened in a test world does not carry the world into its later events', async () => {
    /** @type {net.Socket | null} */
    let serverSide = null;
    const server = net.createServer((socket) => { serverSide = socket; socket.on('error', () => {}); });
    servers.push(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const { port } = /** @type {net.AddressInfo} */ (server.address());
    const remove = allowOwnEndpoint(() => `tcp://127.0.0.1:${port}`);
    /** @type {net.Socket | null} */
    let client = null;
    try {
        /** @type {boolean[]} */
        const seen = [];
        const outcome = await runInTestWorld(() => new Promise((resolve, reject) => {
            const socket = net.connect(port, '127.0.0.1');
            client = socket;
            // The handler is attached inside the world: what it sees depends on the socket only.
            socket.on('data', () => { seen.push(inTestWorld()); });
            socket.once('connect', () => resolve(socket));
            socket.once('error', reject);
        }));
        assert.ok(outcome.ok, outcome.ok ? '' : String(/** @type {any} */ (outcome).error));
        const socket = /** @type {net.Socket} */ (outcome.ok && outcome.value);
        assert.equal(inTestWorld(), false);
        await new Promise((resolve) => { const wait = () => (serverSide ? resolve(undefined) : setImmediate(wait)); wait(); });
        const got = new Promise((resolve) => socket.once('data', resolve));
        /** @type {net.Socket} */ (/** @type {unknown} */ (serverSide)).write('a subscriber message');
        await got;
        assert.deepEqual(seen, [false], 'the data event of a pooled socket runs outside the finished test');
    } finally {
        remove();
        /** @type {net.Socket | null} */ (client)?.destroy();
        /** @type {net.Socket | null} */ (serverSide)?.destroy();
    }
});
