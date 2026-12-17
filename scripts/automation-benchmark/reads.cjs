'use strict';
const assert = require('node:assert/strict');
const { stats, sampleMemory, parallelFor, clientPool, headers } = require('./metrics.cjs');

function readRoutes(ctx) {
    const { users: N, uid, aid, count, history, shared } = ctx;
    const routes = {
        list: () => '',
        active: () => '/_runs/active',
        recent: () => '/_runs/recent?limit=50',
        facets: () => '/_runs/facets?range=24',
        get: (n) => '/' + aid(n, 1),
        ready: (n) => '/' + aid(n, 1) + '/readiness',
        runs: (n) => '/' + aid(n, 1) + '/runs?limit=50',
        deny: () => '/' + aid(N + 1, 1),
        shared: (n) => '/' + aid(0, (n % shared) + 1),
        permissions: () => '/' + aid(0, 1) + '/runs?limit=50',
    };
    const roles = ['run', 'view', 'edit', 'view', 'run'];

    const checks = {
        list: (j, n) => {
            assert.equal(j.automations.length, count + shared);
            let mine = 0;
            for (const a of j.automations) {
                if (a.userId === uid(n)) {
                    mine++;
                    assert.equal(a.myRole, 'owner');
                    continue;
                }
                assert.equal(a.userId, uid(0));
                assert.equal(a.myRole, roles[Number(a.id.split('_').at(-1)) - 1]);
                assert.equal(a.builderSession, null);
                if (a.myRole === 'run') assert.ok(!a.definition.steps && a.definitionRedacted);
            }
            assert.equal(mine, count);
        },
        active: (j, n) => {
            assert.equal(j.active.length, 1);
            assert.equal(j.active[0].automationId, aid(0, 1));
            assert.equal(j.active[0].runId, 'bench_wait_' + n);
        },
        recent: (j, n) => {
            assert.equal(j.runs.length, history);
            assert.ok(
                j.runs.every((a) => a.userId === uid(n) && a.canStart && a.stepsTotal === 8),
                'history scope and counts',
            );
        },
        facets: (j, n) => {
            assert.equal(j.facets.automationsTotal, count);
            assert.ok(j.facets.automations.every((a) => a.automationId.startsWith('bench_a_' + n + '_')));
            assert.equal(j.facets.status.success + j.facets.status.error, history);
        },
        get: (j, n) => {
            assert.equal(j.automation.id, aid(n, 1));
            assert.equal(j.automation.myRole, 'owner');
            assert.ok(j.automation.builderSession);
        },
        ready: (j, n) => assert.ok(j.stepsComplete.ok, 'readiness'),
        runs: (j, n) => {
            assert.ok(
                j.runs.length >= 3 && j.runs.every((a) => a.automationId === aid(n, 1)) && j.myRole === 'owner',
            );
        },
        shared: (j, n) => {
            assert.equal(j.automation.myRole, roles[n % shared]);
            assert.equal(j.automation.builderSession, null);
            if (j.automation.myRole === 'run')
                assert.ok(j.automation.definitionRedacted && !j.automation.definition.steps);
        },
        deny: (j) => assert.ok(!j.automation),
        permissions: (j, n) => {
            assert.equal(j.onlyMine, true);
            assert.equal(j.facets.all, 1);
            assert.equal(j.runs.length, 1);
            assert.equal(j.runs[0].id, 'bench_wait_' + n);
        },
    };
    async function read(http, name, n) {
        const url = '/api/automation' + routes[name](n);
        const t = performance.now();
        const { statusCode, body } = await http.request(n, {
            path: url, method: 'GET', headers: headers(ctx, n), signal: AbortSignal.timeout(90000),
        });
        const txt = await body.text();
        const dt = performance.now() - t;
        const expected = name === 'deny' ? 403 : 200;
        if (statusCode !== expected) throw Object.assign(Error(name + ' unexpected HTTP status'), { code: 'HTTP_' + statusCode });
        const json = JSON.parse(txt);
        checks[name](json, n);
        return { dt, name, statusCode };
    }

    return { read, kinds: Object.keys(routes) };
}

module.exports = async function reads(ctx) {
    const { query, users: N, write } = ctx;
    const { read, kinds } = readRoutes(ctx);
    async function sqlTotals() {
        const {
            rows: [{ calls, ms }],
        } = await query(`SELECT sum(calls)::int calls, sum(total_exec_time)::float ms
      FROM pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())`);
        return { calls, ms };
    }
    async function measure(concurrency, samples) {
        const http = clientPool(ctx, concurrency);
        const results = [];
        const monitor = sampleMemory(ctx.serverPids);
        try {
            // Warm each route once and verify permissions before the timed pass.
            for (const [index, name] of kinds.entries()) await read(http, name, (index % N) + 1);
            const before = await sqlTotals();
            const start = performance.now();
            await parallelFor(concurrency, samples, async (idx) => {
                const n = (idx % N) + 1;
                const name = kinds[(n - 1 + Math.floor(idx / N)) % kinds.length];
                results.push(await read(http, name, n));
            });
            const ms = performance.now() - start;
            const after = await sqlTotals();
            assert.equal(results.length, samples);
            const oneDecimal = (x) => Math.round(10 * x) / 10;
            write({
                phase: 'reads',
                users: N,
                concurrency,
                samples,
                elapsedMs: Math.round(ms),
                requestsPerSec: oneDecimal((1000 * samples) / ms),
                peakServerMiB: monitor.peak(),
                sqlPerRequest: oneDecimal((after.calls - before.calls) / samples),
                sqlMsPerRequest: oneDecimal((after.ms - before.ms) / samples),
                latencyMs: stats(results.map((r) => r.dt)),
                forbidden: results.filter((r) => r.statusCode === 403).length,
                routes: Object.fromEntries(
                    kinds.map((name) => [name, stats(results.filter((r) => r.name === name).map((r) => r.dt))]),
                ),
            });
        } finally {
            monitor.stop();
            await http.destroy();
        }
    }
    await measure(ctx.parallel, N * kinds.length);
    if (N > ctx.parallel) await measure(N, N);
};
module.exports.readRoutes = readRoutes;
