'use strict';

// Only the isolated launcher can configure a target. Never read a user's
// .env, accept a base URL, or run against an existing application database.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { createRequire } = require('node:module');
const { networkInterfaces } = require('node:os');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { existsSync } = require('node:fs');

const base = (port) => 'http://127.0.0.1:' + port;
const write = (data) => process.stdout.write(JSON.stringify(data) + '\n');

function configure() {
    assert.equal(__dirname, '/scenario');
    assert.equal(process.cwd(), '/app');
    assert.ok(!existsSync('/.env') && !existsSync('/app/.env'));
    assert.ok(
        Object.values(networkInterfaces())
            .flat()
            .every((info) => info.internal),
    );
    assert.ok(/^[0-9a-f]{64}$/.test(process.env.POSTGRES_PASSWORD));
    const url = 'postgresql://bench:' + process.env.POSTGRES_PASSWORD + '@127.0.0.1:5432/bf_automation_bench';
    const secret = (bytes) => randomBytes(bytes).toString('hex');
    const users = Number(process.argv[2]);
    const seconds = Number(process.argv[4] ?? 0);
    assert.ok(Number.isInteger(seconds) && (seconds === 0 || (users === 5 ? seconds === 8 : seconds >= 30 && seconds <= 3600)));
    assert.ok(users === 5 || users === (seconds ? 1000 : 500));
    const replicas = Number(process.argv[3]);
    assert.ok(replicas === 1 || replicas === 2);
    const cross = process.argv[5] === '1';
    assert.ok(!cross || (replicas === 2 && seconds === 0));
    Object.assign(process.env, {
        LOG_FORMAT: 'json',
        LOG_LEVEL: 'error',
        SERVER_PORT: '3031',
        DB_POOL_MAX: String(40 / replicas),
        DB_POOL_PROCESSES: String(replicas),
        CLIENT_PORT: '3002',
        CORS_ORIGIN: 'http://localhost:3002',
        APP_URL: 'http://localhost:3002',
        DEPLOYMENT_MODE: 'self-hosted',
        ALLOW_SIGNUPS: 'false',
        ALLOW_PASSWORD_LOGIN: 'true',
        DEMO_MODE_ENABLED: 'false',
        SESSION_SECRET: secret(48),
        MASTER_ENCRYPTION_KEY: secret(32),
        RUSTFS_SECRET_KEY: secret(24),
        SERVICES_API_KEY: secret(24),
        BROWSER_WS_PATH: secret(24),
        INIT_ADMIN_PASSWORD: secret(16) + 'aB1!',
        CORE_DATABASE_URL: url,
        DATABASE_URL: url,
        MONITORING_DATABASE_URL: url,
    });
    return { users, url, replicas, seconds, cross };
}

function service(script, port = 3031, scenario = null, redisUrl = '') {
    // Isolate product logs from machine-readable results and session data.
    // Never print request headers, server configuration or tokens on failure.
    const args = scenario ? ['--require', '/scenario/provider.cjs', script] : [script];
    const child = spawn(process.execPath, args, {
        stdio: scenario ? ['ignore', 'ignore', 'ignore', 'ipc'] : 'ignore',
        env: { ...process.env, SERVER_PORT: String(port), BENCH_STREAM_MS: String(scenario?.streamMs || 0),
            ...(redisUrl ? { REDIS_URL: redisUrl } : {}) },
    });
    if (scenario) child.on('message', scenario.providerEvent);
    const exited = once(child, 'exit');
    return { child, exited, port };
}

async function ready({ child, port }) {
    const until = performance.now() + 150_000;
    while (performance.now() < until && child.exitCode === null && !child.signalCode) {
        const response = await fetch(base(port) + '/api/ready', { signal: AbortSignal.timeout(5000) }).catch(() => null);
        if (response?.ok && (await response.json()).ready) return;
        if (response && !response.bodyUsed) await response.body?.cancel();
        await delay(400);
    }
    throw new Error('Isolated Bee Flow server did not become ready');
}

async function stop({ child, exited }) {
    if (child.exitCode === null) child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    await exited;
    clearTimeout(timer);
}

async function main() {
    const { users, url, replicas, seconds, cross } = configure();
    const fromServer = createRequire('/app/package.json');
    const { Pool } = fromServer('pg');
    const pg = new Pool({ connectionString: url, max: 10 });
    const query = (sql, params) => pg.query(sql, params);
    const {
        rows: [db],
    } = await query(`SELECT current_database() AS name,
        current_setting('server_version') AS version, to_regclass('public.users') AS existing`);
    assert.equal(db.name, 'bf_automation_bench');
    assert.equal(db.existing, null, 'The database must be empty');
    await query('CREATE EXTENSION pg_stat_statements');
    write({ phase: 'migration', users, replicas, node: process.version, postgres: db.version });
    const [status] = await service('migrateDb.js').exited;
    assert.equal(status, 0, 'Database migration failed');
    const fixture = require('./fixture.cjs');
    const ctx = { ...fixture, users, fromServer, pg, query, replicas, write, delay, parallel: Math.min(users, 16) };
    await fixture.seed(ctx);
    const mixed = seconds ? await require('./mixed.cjs').prepare(ctx, seconds) : null;
    const link = cross ? await require('./replicas.cjs').redisLink() : null;
    const servers = Array.from({ length: replicas }, (_, i) => service('index.js', 3031 + i, mixed, link?.urls[i]));
    try {
        await Promise.all(servers.map(ready));
        const cookies = await fixture.sessions(ctx);
        const client = {
            ...ctx, cookies, link,
            bases: servers.map((s) => base(s.port)),
            serverPids: servers.map((s) => s.child.pid),
        };
        write({
            phase: 'ready',
            accounts: cookies.length,
            workflows: (users + 2) * fixture.count,
            history: fixture.history * users,
            sharedWaiting: users + 1,
        });
        if (link) {
            await require('./execute.cjs')(client);
        } else if (mixed) {
            await mixed.run(client);
        } else {
            await require('./reads.cjs')(client);
            await require('./edit.cjs')(client);
            await require('./execute.cjs')(client);
            await require('./background.cjs')(ctx);
            await require('./membership.cjs')(client);
        }
        assert.ok(servers.every(({ child }) => child.exitCode === null && !child.signalCode));
        write({ phase: 'passed', users, replicas });
    } finally {
        await Promise.all(servers.map(stop));
        if (link) await link.close();
        await pg.end();
    }
}

main().then(
    () => process.exit(0),
    (err) => {
        // Avoid serialising error objects (they can carry a complete request).
        const location = String(err.stack)
            .split('\n')
            .find((line) => line.includes('/scenario/'));
        console.error(err.name, location?.trim() ?? 'during local benchmark', err.code ?? '');
        process.exit(1);
    },
);
