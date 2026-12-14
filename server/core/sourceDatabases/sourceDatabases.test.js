'use strict';

/**
 * Where a database source may connect (databaseHost.mts) and how a PostgreSQL read is made
 * (postgresSourceClient.mts): the guard refuses the address of Bee Flow's own database, Redis and
 * sidecars, link-local and (in the cloud) private addresses; the connection goes to the address the
 * check looked at; a read is READ ONLY with a time-out and a limit; nothing of the password is said.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/sourceDatabases/sourceDatabases.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { assertDatabaseHost, ownServiceRefusal, _setDatabaseHostLookupForTests } = require('./databaseHost.mts');
const { readPostgres, _setPostgresDriverForTests, DatabaseReadError } = require('./postgresSourceClient.mts');
const firebirdHost = require('../../integrations/firebirdHost.mts');

const HOSTS = {
    'db.example.test': ['93.184.216.34'],
    'core-db': ['10.1.0.5'],
    'cache': ['10.1.0.6'],
    'guard-service': ['10.1.0.7'],
    'lan-db': ['10.9.9.9'],
    'meta': ['169.254.169.254'],
    'both': ['93.184.216.34', '169.254.169.254'],
};
const lookup = async (host) => {
    const found = HOSTS[host];
    if (!found) throw new Error('ENOTFOUND');
    return found.map((address) => ({ address, family: 4 }));
};
const ENV = {
    DEPLOYMENT_MODE: 'cloud',
    CORE_DATABASE_URL: 'postgresql://u:p@core-db:5432/beeflow_core',
    STUDIO_APP_DATABASE_URL: 'postgresql://u:p@core-db:5432/beeflow_apps',
    REDIS_URL: 'redis://cache:6379',
    PII_SERVICE_URL: 'http://guard-service:8100',
};

test.beforeEach(() => _setDatabaseHostLookupForTests(lookup));
test.after(() => _setDatabaseHostLookupForTests(null));

const refused = async (host, port, database, env = ENV) => assertDatabaseHost(host, port, database, env).then(() => null, (e) => e.code);

test('a public host is dialled at the address the check looked at', async () => {
    assert.equal(await assertDatabaseHost('db.example.test', 5432, 'd', ENV), '93.184.216.34');
});

test('the address of Bee Flow\'s own database, Redis and sidecars is refused, by name or by literal address, in every mode', async () => {
    for (const mode of ['cloud', 'self-hosted']) {
        const env = { ...ENV, DEPLOYMENT_MODE: mode };
        assert.equal(await refused('core-db', 5432, 'other', env), 'host_refused', `the server of the core database (${mode})`);
        assert.equal(await refused('10.1.0.5', 5432, 'beeflow_core', env), 'host_refused', 'the same server by its address');
        assert.equal(await refused('cache', 6379, null, env), 'host_refused', 'redis');
        assert.equal(await refused('10.1.0.6', 6379, null, env), 'host_refused');
        assert.equal(await refused('guard-service', 8100, null, env), 'host_refused', 'a sidecar');
        assert.equal(await refused('10.1.0.7', 8100, null, env), 'host_refused');
    }
    // Another port of the same machine is another service.
    assert.equal(await refused('10.1.0.5', 5433, 'x', { ...ENV, DEPLOYMENT_MODE: 'self-hosted' }), null);
});

test('the operator may allow ANOTHER database on the server of the own one, never the own databases', async () => {
    const env = { ...ENV, DEPLOYMENT_MODE: 'self-hosted', STUDIO_WH_DB_ALLOW_OWN_SERVER: '1' };
    assert.equal(await refused('core-db', 5432, 'business', env), null);
    assert.equal(await refused('core-db', 5432, 'beeflow_core', env), 'host_refused');
    assert.equal(await refused('core-db', 5432, 'BEEFLOW_APPS', env), 'host_refused', 'whatever the capitals');
    assert.equal(await refused('core-db', 5432, null, env), 'host_refused', 'a connection that names no database is the own one');
    assert.equal(await refused('cache', 6379, 'business', env), 'host_refused', 'redis stays refused');
    assert.equal(await ownServiceRefusal(['10.1.0.7'], 8100, 'business', env), 'own_service');
});

test('where the own database is on loopback, every loopback or unspecified address of the machine is the own server', async () => {
    const env = { DEPLOYMENT_MODE: 'self-hosted', CORE_DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/beeflow_core' };
    for (const host of ['127.0.0.2', '127.255.0.9', '0.0.0.0', '::1', '::', '[0:0:0:0:0:0:0:1]', '::ffff:127.0.0.3', '::ffff:7f00:2', '::ffff:0.0.0.0']) {
        assert.equal(await refused(host, 5432, 'business', env), 'host_refused', `${host} is this machine`);
    }
    assert.equal(await refused('10.1.0.9', 5432, 'business', env), null, 'another machine of the network is not');
    assert.equal(await refused('127.0.0.2', 5433, 'business', env), null, 'another port of the machine is another service');
    // The own database by the name of the machine: the same rule.
    assert.equal(await refused('0.0.0.0', 5432, 'business', { ...env, CORE_DATABASE_URL: 'postgresql://u:p@[::1]:5432/beeflow_core' }), 'host_refused');
});

test('link-local and metadata addresses are refused in every mode, also behind a name that has one more address', async () => {
    for (const mode of ['cloud', 'self-hosted']) {
        const env = { ...ENV, DEPLOYMENT_MODE: mode };
        assert.equal(await refused('169.254.169.254', 5432, 'd', env), 'host_refused');
        assert.equal(await refused('meta', 5432, 'd', env), 'host_refused');
        assert.equal(await refused('both', 5432, 'd', env), 'host_refused', 'one bad address among the good ones refuses the name');
    }
});

test('a private address is refused in the cloud unless the operator lists the host, and allowed on a self-hosted server', async () => {
    assert.equal(await refused('lan-db', 5432, 'd'), 'host_private');
    assert.equal(await refused('lan-db', 5432, 'd', { ...ENV, STUDIO_WH_DB_ALLOWED_HOSTS: 'lan-db' }), null);
    assert.equal(await refused('lan-db', 5432, 'd', { ...ENV, STUDIO_WH_DB_ALLOW_PRIVATE_HOSTS: '1' }), null);
    assert.equal(await refused('lan-db', 5432, 'd', { ...ENV, DEPLOYMENT_MODE: 'self-hosted' }), null);
    assert.equal(await refused('nowhere.example.test', 5432, 'd'), 'host_unresolved');
});

test('a name that answers another address the second time (DNS rebinding) is dialled at the first, checked one', async () => {
    let calls = 0;
    _setDatabaseHostLookupForTests(async (host) => (host === 'rebind.example.test' ? [{ address: ++calls === 1 ? '93.184.216.34' : '10.1.0.5', family: 4 }] : lookup(host)));
    assert.equal(await assertDatabaseHost('rebind.example.test', 5432, 'd', ENV), '93.184.216.34');
    assert.equal(calls, 1, 'the name is looked up once: the address returned is the one to dial');
});

test('the Firebird host rule refuses the same own servers', async () => {
    firebirdHost._setHostLookupForTests(lookup);
    process.env.REDIS_URL = ENV.REDIS_URL;
    try {
        await assert.rejects(() => firebirdHost.assertReachableHost('cache', 6379), /Bee Flow's own servers/);
        assert.equal(await firebirdHost.assertReachableHost('db.example.test', 3050), '93.184.216.34');
    } finally {
        delete process.env.REDIS_URL;
        firebirdHost._setHostLookupForTests(null);
    }
});

// ── The read ────────────────────────────────────────────────────────────────────────────────

const STATEMENT = 'SELECT "a" FROM "t" WHERE "a" > $1';
const CREDS = { host: 'db.example.test', port: 5432, database: 'd', user: 'reader', password: 'sekret-pw-123', sslmode: 'require' };

function fakeDriver(over = {}) {
    const log = { configs: [], statements: [], ended: 0 };
    class Client {
        constructor(config) { log.configs.push(config); }
        on() {}
        async connect() { if (over.connect) throw over.connect; }
        async query(text, values) {
            log.statements.push([text, values]);
            if (over.query && !/^(BEGIN|SET|ROLLBACK)/.test(text)) throw over.query;
            return { rows: over.rows ?? [{ a: 1 }, { a: 2 }, { a: 3 }] };
        }
        async end() { log.ended++; }
    }
    return { log, driver: { Client, types: { getTypeParser: () => (v) => v } } };
}

test('a read is READ ONLY with a time-out, dials the checked address, binds its values, and closes', async () => {
    const { log, driver } = fakeDriver();
    _setPostgresDriverForTests(driver);
    const old = process.env.DEPLOYMENT_MODE;
    process.env.DEPLOYMENT_MODE = 'cloud';
    try {
        const out = await readPostgres(CREDS, STATEMENT, ['5'], { maxRows: 2, timeZone: 'Europe/Amsterdam' });
        assert.equal(out.rows.length, 2);
        assert.equal(out.truncated, true);
        assert.equal(log.configs[0].host, '93.184.216.34', 'the address, not the name');
        assert.equal(log.configs[0].ssl.servername, 'db.example.test', 'TLS still names the host');
        assert.match(log.configs[0].options, /default_transaction_read_only=on/);
        const sql = log.statements.map(([t]) => t);
        assert.equal(sql[0], 'BEGIN READ ONLY');
        assert.match(sql[1], /^SET LOCAL TIME ZONE 'Europe\/Amsterdam'$/);
        assert.match(sql[2], /^SET LOCAL statement_timeout = 120000$/);
        assert.deepEqual(log.statements[3], [STATEMENT, ['5']], 'the statement as built, with its value bound');
        assert.equal(sql[sql.length - 1], 'ROLLBACK');
        assert.equal(log.ended, 1);
    } finally {
        if (old === undefined) delete process.env.DEPLOYMENT_MODE; else process.env.DEPLOYMENT_MODE = old;
        _setPostgresDriverForTests(null);
    }
});

test('a refused host opens no connection, and no failure says the password or the driver\'s words', async () => {
    const { log, driver } = fakeDriver();
    _setPostgresDriverForTests(driver);
    const env = process.env.DEPLOYMENT_MODE;
    try {
        process.env.DEPLOYMENT_MODE = 'cloud';
        await assert.rejects(() => readPostgres({ ...CREDS, host: 'lan-db' }, 'SELECT 1'), (e) => e instanceof DatabaseReadError && e.code === 'host_private');
        assert.equal(log.configs.length, 0, 'no socket to an address the guard refuses');
        for (const [code, expected] of [['28P01', 'login_failed'], ['3D000', 'database_not_found'], ['57014', 'statement_timeout'], ['42P01', 'relation_unreadable'], ['ECONNREFUSED', 'connect_failed']]) {
            const failing = fakeDriver({ query: Object.assign(new Error(`boom password=${CREDS.password}`), { code }), connect: code === 'ECONNREFUSED' ? Object.assign(new Error(`boom ${CREDS.password}`), { code }) : undefined });
            _setPostgresDriverForTests(failing.driver);
            await assert.rejects(() => readPostgres(CREDS, 'SELECT 1'), (e) => {
                assert.equal(e.code, expected);
                assert.ok(!e.message.includes(CREDS.password) && !e.message.includes('boom'), e.message);
                return true;
            });
            assert.equal(failing.log.ended, 1, 'the connection is closed after a failure too');
        }
    } finally {
        if (env === undefined) delete process.env.DEPLOYMENT_MODE; else process.env.DEPLOYMENT_MODE = env;
        _setPostgresDriverForTests(null);
    }
});

test('an answer over the byte limit is refused with a sentence', async () => {
    const { driver } = fakeDriver({ rows: [{ a: 'x'.repeat(5000) }] });
    _setPostgresDriverForTests(driver);
    process.env.STUDIO_WH_DB_MAX_BYTES = '1000';
    try {
        await assert.rejects(() => readPostgres(CREDS, 'SELECT 1'), (e) => e.code === 'read_too_large');
    } finally {
        delete process.env.STUDIO_WH_DB_MAX_BYTES;
        _setPostgresDriverForTests(null);
    }
});
