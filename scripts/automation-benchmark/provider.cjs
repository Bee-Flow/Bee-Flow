'use strict';

// Preloaded only by main.cjs inside the isolated runner. Keep the real
// provider selection, request limits, streaming callbacks and chat storage.
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { networkInterfaces } = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');

assert.equal(__dirname, '/scenario');
assert.equal(process.cwd(), '/app');
assert.ok(Object.values(networkInterfaces()).flat().every((address) => address.internal));
const streamMs = Number(process.env.BENCH_STREAM_MS);
assert.ok(streamMs === 1000 || streamMs === 20000);
const fromServer = createRequire('/app/package.json');
fromServer('./telemetry/otel');
const { openaiAdapter } = fromServer('./core/providers');
const usage = { prompt_tokens: 1200, completion_tokens: 100 };
openaiAdapter.listModels = async () => [{ id: 'gpt-4o', name: 'gpt-4o' }];
openaiAdapter.chat = async () => ({ content: 'Synthetic title', toolCalls: null, usage: { ...usage } });
openaiAdapter.stream = async (_key, _url, _model, _messages, options, onEvent) => {
    const started = performance.now();
    process.send('start');
    try {
        const signal = options?.signal;
        await delay(200, undefined, { signal });
        const firstMs = Math.round(performance.now() - started);
        onEvent('text', { text: 'Benchmark response after ' + firstMs + ' ms. ' });
        // Anchor each chunk to the same start so timeouts do not accumulate.
        const count = streamMs / 200;
        for (let i = 2; i <= count; i++) {
            await delay(started + i * 200 - performance.now(), undefined, { signal });
            onEvent('text', { text: i === count ? 'Complete.' : 'sample ' });
        }
        onEvent('done', { ...usage, stop_reason: 'stop' });
    } finally {
        process.send('end');
    }
};

// Same 17-bit code as corpus.cjs. Only embedding inference is synthetic.
// Both pgvector and full-text ranking run in PostgreSQL.
fromServer('./core/kb/localKBIngest');
fromServer('./core/kb/localSearch').wire({
    dispatchEmbedTexts: async (texts) => ({
        vectors: texts.map((text) => {
            const n = Number(/fixture(\d+)/.exec(text)?.[1]);
            assert.ok(n > 0 && n <= 100000);
            return Array.from({ length: 17 }, (_, i) => (n & (1 << i)) ? 1 : -1);
        }),
        source: 'benchmark', model: 'benchmark',
    }),
});
