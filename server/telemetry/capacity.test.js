// @typecheck strict
'use strict';
const { test, after, before, describe } = require('node:test');
const assert = require('node:assert/strict');
const { IncomingMessage, ServerResponse } = require('node:http');
const { Socket } = require('node:net');
const { Client, Pool } = require('pg');
const { MeterProvider, PeriodicExportingMetricReader, InMemoryMetricExporter, AggregationTemporality } =
    require('@opentelemetry/sdk-metrics');
const { enableCapacity, observeStreams, observeCheckouts, observeModelStream, recordJobAge, recordRunRelay } = require('./capacity.mts');
const { createTurnTiming, timedSend } = require('../usecases/ai/directChat/turnTiming.mts');
const { withBusyRetry } = require('../usecases/ai/directChat/busyRetry.mts');
const { createProviderLimiter } = require('../core/llm/providerLimiter');

const reader = new PeriodicExportingMetricReader({
    exporter: new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE),
});
const provider = new MeterProvider({ readers: [reader] });
after(() => provider.shutdown());

async function points(/** @type {string} */ name) {
    const { resourceMetrics, errors } = await reader.collect();
    assert.deepEqual(errors, []);
    const all = resourceMetrics.scopeMetrics.flatMap(s => s.metrics);
    const metric = all.find(m => m.descriptor.name === name);
    assert.ok(metric, name);
    return metric.dataPoints;
}

function response() {
    return new ServerResponse(new IncomingMessage(new Socket()));
}

test('telemetry off leaves connect and writeHead untouched', () => {
    const pool = new Pool();
    const res = response();
    const { connect } = pool;
    const { writeHead } = res;
    observeCheckouts(pool, 'studio');
    observeStreams(res);
    assert.equal(pool.connect, connect);
    assert.equal(res.writeHead, writeHead);
});

describe('OpenTelemetry capacity metrics', () => {
    before(() => enableCapacity(provider.getMeter('capacity-test')));

    test('Redis run counts distinguish missed publishes without user or workflow identifiers', async () => {
        recordRunRelay('dropped');
        recordRunRelay('dropped');
        recordRunRelay('received');
        const counts = await points('automation.run.relay');
        assert.deepEqual(counts.map(c => [c.attributes, c.value]), [[{ result: 'dropped' }, 2], [{ result: 'received' }, 1]]);
    });

    test('one open SSE response per stream, including writeHead and flushHeaders, released exactly once', async () => {
        const [normal, finished, aborted, failed] = [response(), response(), response(), response()];
        for (const res of [normal, finished, aborted, failed]) observeStreams(res);
        normal.writeHead(200, { 'Content-Type': 'application/json' });
        finished.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        aborted.setHeader('content-type', 'text/event-stream');
        aborted.flushHeaders();
        failed.writeHead(200, { 'Content-Type': 'text/event-stream' });
        assert.equal((await points('sse.streams.active'))[0].value, 3);
        finished.emit('finish');
        finished.emit('close');
        aborted.emit('close');
        failed.emit('error', Error('closed'));
        failed.emit('close');
        assert.equal((await points('sse.streams.active'))[0].value, 0);
    });

    test('model streams close on success and failure, without counting retry sleep', async () => {
        let calls = 0;
        const result = await withBusyRetry(() => observeModelStream(async () => {
            assert.equal((await points('llm.streams.active'))[0].value, 1);
            if (!calls++) throw Error('busy');
            return 42;
        }), {
            streamed: () => false, busyInfo: () => ({ status: 429, retryAfterMs: 1 }), retries: 1,
            wait: async () => { assert.equal((await points('llm.streams.active'))[0].value, 0); },
        });
        assert.equal(result, 42);
        assert.equal((await points('llm.streams.active'))[0].value, 0);
        const waits = await points('llm.queue.wait');
        assert.deepEqual(waits[0].attributes, { kind: 'chat_retry' });
    });

    test('the first non-blank content is recorded once excluding progress and reasoning', async () => {
        let now = 100;
        const timing = createTurnTiming(50, () => now);
        const send = timedSend(timing, (/** @type {string} */ _event, /** @type {unknown} */ _payload) => true);
        for (const event of ['phase', 'thinking', 'kb_sources']) send(event, { text: 'private' });
        send('content', { text: '   ' });
        send('content', {});
        assert.equal(timing.firstTextAt, null);
        now = 470;
        assert.equal(send('content', { text: 'private' }), true);
        now += 1;
        send('content', { text: 'more' });
        const [first] = await points('llm.first_text.duration');
        assert.deepEqual(first.attributes, {});
        assert.ok(typeof first.value === 'object');
        assert.equal(first.value.count, 1);
        assert.equal(first.value.sum, 420);
    });

    test('admission wait uses the limiter clock and carries no provider or user identifier', async () => {
        let now = 0;
        const limiter = createProviderLimiter({
            env: { LLM_PROVIDER_RPM: '1', LLM_PROVIDER_TPM: '0' },
            now: () => now, sleep: async ms => { now += ms; },
        });
        await limiter.acquire('sensitive');
        await limiter.acquire('sensitive');
        const point = (await points('llm.queue.wait')).find(p => p.attributes.kind === 'admission');
        assert.ok(point && typeof point.value === 'object');
        assert.deepEqual(point.attributes, { kind: 'admission' });
        assert.equal(point.value.count, 2);
        assert.equal(point.value.sum, 60000);
    });

    test('queue ages are bounded by zero and a missing timestamp does not produce a sample', async () => {
        recordJobAge('studio_data', NaN);
        recordJobAge('studio_data', -3);
        recordJobAge('automation_event', 4200);
        const ages = await points('job.queue.age');
        assert.deepEqual(ages.map(p => [p.attributes, typeof p.value === 'object' && p.value.sum]), [
            [{ queue: 'studio_data' }, 0], [{ queue: 'automation_event' }, 4200],
        ]);
    });

    test('a checkout is measured once for pool.query, direct clients and timeouts', async t => {
        // Keep the real pg-pool queue and timeouts, replacing just the client's I/O.
        class LocalClient extends Client {}
        t.mock.method(LocalClient.prototype, 'connect', (/** @type {() => void} */ cb) => queueMicrotask(cb));
        t.mock.method(LocalClient.prototype, 'query', (
            /** @type {unknown} */ _sql, /** @type {unknown} */ _params,
            /** @type {(err: null, data: object) => void} */ cb,
        ) => {
            queueMicrotask(() => cb(null, { rows: [{ value: 1 }] }));
        });
        const options = { max: 1, connectionTimeoutMillis: 20, Client: LocalClient };
        const pool = new Pool(options);
        observeCheckouts(pool, 'core');
        // pg-pool unrefs its checkout timeout. A real socket keeps the loop alive.
        const socket = setTimeout(() => {}, 5000);
        try {
            const holder = await pool.connect();
            try {
                await assert.rejects(pool.connect(), /timeout/);
                await assert.rejects(pool.query('example'), /timeout/);
            } finally {
                holder.release();
            }
            assert.equal((await pool.query('example')).rows[0].value, 1);
            const times = await points('db.pool.wait');
            assert.equal(times.length, 2);
            for (const point of times) {
                assert.equal(point.attributes.pool, 'core');
                assert.ok(typeof point.value === 'object');
                assert.equal(point.value.count, 2);
            }
            assert.deepEqual(times.map(p => p.attributes.status).sort(), ['error', 'ok']);
        } finally {
            clearTimeout(socket);
            await pool.end();
        }
    });
});
