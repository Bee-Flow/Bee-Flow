'use strict';
const { readFileSync } = require('node:fs');

function stats(values) {
    if (!values.length) return null;
    const times = [...values].sort((a, b) => a - b);
    const p = (q) => Math.round(10 * times[Math.ceil(q * times.length) - 1]) / 10;
    return { n: times.length, p50: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1) };
}

function sampleMemory(pid) {
    let peak = 0;
    function measure() {
        const info = readFileSync('/proc/' + pid + '/status', 'utf8');
        peak = Math.max(peak, Math.round(Number(/VmRSS:\s*(\d+)/.exec(info)?.[1]) / 1024));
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
    return new Pool(ctx.base, { connections, pipelining: 1, headersTimeout: 90000, bodyTimeout: 240000 });
}

function headers(ctx, n) {
    return { cookie: ctx.cookies[n - 1], 'X-Beeflow-Client': 'web' };
}

module.exports = { stats, sampleMemory, parallelFor, clientPool, headers };
