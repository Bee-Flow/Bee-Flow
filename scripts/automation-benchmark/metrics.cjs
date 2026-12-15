'use strict';
const { readFileSync } = require('node:fs');

function stats(values) {
    if (!values.length) return null;
    const times = [...values].sort((a, b) => a - b);
    const p = (q) => Math.round(10 * times[Math.ceil(q * times.length) - 1]) / 10;
    return { n: times.length, p50: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1) };
}

function sampleMemory(pids) {
    let peak = 0;
    function measure() {
        const kib = pids.reduce((sum, pid) => {
            const info = readFileSync('/proc/' + pid + '/status', 'utf8');
            return sum + Number(/VmRSS:\s*(\d+)/.exec(info)?.[1]);
        }, 0);
        peak = Math.max(peak, Math.round(kib / 1024));
    }
    measure();
    const timer = setInterval(measure, 100);
    return { peak: () => peak, stop: () => clearInterval(timer) };
}

async function parallelFor(limit, total, op) {
    let idx = 0;
    const workers = Array.from({ length: Math.min(limit, total) }, async () => {
        while (idx < total) await op(idx++);
    });
    await Promise.all(workers);
}

function clientPool(ctx, connections) {
    const { Pool } = ctx.fromServer('undici');
    const pools = ctx.bases.map((origin) => new Pool(origin, {
        connections: Math.ceil(connections / ctx.replicas),
        pipelining: 1, headersTimeout: 90000, bodyTimeout: 240000,
    }));
    // Model sticky event streams. Pass a different route for the second
    // editor tab to check that revision enforcement is shared across APIs.
    return {
        request: (route, options) => pools[(route - 1) % pools.length].request(options),
        destroy: () => Promise.all(pools.map((pool) => pool.destroy())),
    };
}

function headers(ctx, n) {
    return { cookie: ctx.cookies[n - 1], 'X-Beeflow-Client': 'web' };
}

module.exports = { stats, sampleMemory, parallelFor, clientPool, headers };
