/**
 * Embedding dispatch — the query/document distinction.
 *
 * EmbeddingGemma and e5 are ASYMMETRIC: a question and the passage answering it
 * only land near each other when each is labelled for its role. Nothing errors
 * when you get it wrong; retrieval just quietly gets worse, which is precisely
 * why it needs a test rather than a comment.
 *
 * Before `kind` existed, `dispatchEmbedTexts` had no way to say which side it
 * was embedding, and its CPU fallback hard-coded 'passage' — so every SEARCH
 * QUERY that reached the CPU embedder was embedded as stored text.
 *
 * Run: cd server && node --test core/embed/dispatch.test.js
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert');
const path = require('path');

// Mutable config/target so the Azure tests below can set them per test; the
// prefix tests leave them empty.
const config = {};
const secrets = {};
let target = null;
const stub = (p, exports) => { require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
stub(path.join(__dirname, '..', '..', 'stores', 'configStore.js'), {
    async getConfig(k) { return config[k]; },
    async getSecret(k) { return secrets[k] ?? null; },
});
stub(path.join(__dirname, 'resolveTarget.js'), { async resolveEmbedTarget() { return target; } });

const { applyModelPrefix, dispatchEmbedTexts, azureEmbed, _setSleepForTests } = require('./dispatch');
// A retry's backoff costs no wall-clock time here.
const waits = [];
_setSleepForTests(async (ms) => { waits.push(ms); });

test('EmbeddingGemma gets its documented prefixes, and they differ by role', () => {
    const [q] = applyModelPrefix(['hoeveel kost het'], 'embedding-gemma', 'query');
    const [d] = applyModelPrefix(['hoeveel kost het'], 'embedding-gemma', 'passage');
    assert.strictEqual(q, 'task: search result | query: hoeveel kost het');
    assert.strictEqual(d, 'title: none | text: hoeveel kost het');
    assert.notStrictEqual(q, d, 'the whole point is that the two sides differ');
});

test('the gemma match is not fooled by naming variants', () => {
    for (const id of ['embedding-gemma', 'EmbeddingGemma', 'google/embeddinggemma-300m', 'embedding-gemma-Q8_0']) {
        const [q] = applyModelPrefix(['x'], id, 'query');
        assert.ok(q.startsWith('task: search result | query:'), `${id} should be recognised as EmbeddingGemma`);
    }
});

test('e5 models reached over HTTP get query:/passage: prefixes', () => {
    assert.deepStrictEqual(applyModelPrefix(['x'], 'multilingual-e5-large', 'query'), ['query: x']);
    assert.deepStrictEqual(applyModelPrefix(['x'], 'multilingual-e5-large', 'passage'), ['passage: x']);
});

test('symmetric models are left completely alone', () => {
    // Prefixing OpenAI's embeddings would put literal "query:" tokens into the
    // vector for no benefit at all.
    for (const id of ['text-embedding-3-small', 'text-embedding-ada-002', 'mistral-embed', 'bge-m3']) {
        assert.deepStrictEqual(applyModelPrefix(['x'], id, 'query'), ['x'], id);
        assert.deepStrictEqual(applyModelPrefix(['x'], id, 'passage'), ['x'], id);
    }
});

test('an unknown or missing model id is a no-op, never a crash', () => {
    assert.deepStrictEqual(applyModelPrefix(['x'], undefined, 'query'), ['x']);
    assert.deepStrictEqual(applyModelPrefix(['x'], null, 'passage'), ['x']);
    assert.deepStrictEqual(applyModelPrefix([], 'embedding-gemma', 'query'), []);
});

test('every text in a batch is prefixed, not just the first', () => {
    const out = applyModelPrefix(['a', 'b', 'c'], 'embedding-gemma', 'passage');
    assert.strictEqual(out.length, 3);
    assert.ok(out.every(t => t.startsWith('title: none | text: ')), 'a partially-prefixed batch would be worse than none');
});

test('anything other than "query" is treated as a document', () => {
    // Defensive: the default must be the storage side, which is what every
    // caller got before the parameter existed.
    for (const kind of ['passage', 'document', undefined, 'nonsense']) {
        const [t] = applyModelPrefix(['x'], 'embedding-gemma', kind);
        assert.strictEqual(t, 'title: none | text: x', `kind=${kind}`);
    }
});

// ── Azure: the v1 GA surface ──────────────────────────────────────────────────
// Azure embeddings go to `POST <origin>/openai/v1/embeddings` with the deployment
// name as `model` in the body and no `api-version`: the same base URL the chat
// adapter builds (utils/azureUrl.js). The old dated route
// (`/openai/deployments/<x>/embeddings?api-version=2024-06-01`) must not come back.

const realFetch = global.fetch;
let calls = [];
function captureFetch() {
    calls = [];
    global.fetch = async (url, init) => {
        calls.push({ url: String(url), init, body: JSON.parse(init.body) });
        const n = JSON.parse(init.body).input.length;
        return new Response(JSON.stringify({ data: Array.from({ length: n }, (_, index) => ({ index, embedding: [index, 1] })) }), { status: 200 });
    };
}
afterEach(() => {
    global.fetch = realFetch;
    target = null;
    for (const k of Object.keys(config)) delete config[k];
    for (const k of Object.keys(secrets)) delete secrets[k];
});

test('configured Azure provider: v1 URL, deployment as model, api-key header, no api-version', async () => {
    captureFetch();
    target = { providerType: 'azure', providerName: 'Azure', endpoint: 'https://res.openai.azure.com/openai/', apiKey: 'k', modelId: 'prod embed' };
    const { vectors, source } = await dispatchEmbedTexts(['a', 'b']);
    assert.strictEqual(source, 'provider');
    assert.strictEqual(vectors.length, 2);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].url, 'https://res.openai.azure.com/openai/v1/embeddings');
    assert.ok(!calls[0].url.includes('api-version'));
    assert.ok(!calls[0].url.includes('/deployments/'));
    assert.deepStrictEqual(calls[0].body, { model: 'prod embed', input: ['a', 'b'] });
    assert.strictEqual(calls[0].init.headers['api-key'], 'k');
    assert.strictEqual(calls[0].init.method, 'POST');
});

test('a pasted dated Azure URL is normalised to v1 too', async () => {
    captureFetch();
    target = {
        providerType: 'azure', apiKey: 'k', modelId: 'emb',
        endpoint: 'https://res.services.ai.azure.com/openai/deployments/emb/embeddings?api-version=2024-06-01',
    };
    await dispatchEmbedTexts(['x']);
    assert.strictEqual(calls[0].url, 'https://res.services.ai.azure.com/openai/v1/embeddings');
});

test('legacy azure_openai_embedding_* config: v1 URL and deployment as model', async () => {
    captureFetch();
    config.azure_openai_embedding_endpoint = 'https://legacy.openai.azure.com/';
    config.azure_openai_embedding_model = 'text-embedding-3-small';
    secrets.azure_openai_embedding_key = 'lk';
    const { source } = await dispatchEmbedTexts(['q']);
    assert.strictEqual(source, 'azure');
    assert.strictEqual(calls[0].url, 'https://legacy.openai.azure.com/openai/v1/embeddings');
    assert.deepStrictEqual(calls[0].body, { model: 'text-embedding-3-small', input: ['q'] });
    assert.strictEqual(calls[0].init.headers['api-key'], 'lk');
});

test('azureEmbed batches by 16 and every batch carries the deployment', async () => {
    captureFetch();
    const texts = Array.from({ length: 20 }, (_, i) => `t${i}`);
    const out = await azureEmbed(texts, 'https://r.openai.azure.com', 'k', 'dep');
    assert.strictEqual(out.length, 20);
    assert.strictEqual(calls.length, 2);
    for (const c of calls) {
        assert.strictEqual(c.url, 'https://r.openai.azure.com/openai/v1/embeddings');
        assert.strictEqual(c.body.model, 'dep');
    }
});

test('non-Azure providers keep their own /v1/embeddings route and Bearer auth', async () => {
    captureFetch();
    target = { providerType: 'openai', endpoint: 'https://api.openai.com', apiKey: 'sk', modelId: 'text-embedding-3-small' };
    await dispatchEmbedTexts(['x']);
    assert.strictEqual(calls[0].url, 'https://api.openai.com/v1/embeddings');
    assert.strictEqual(calls[0].init.headers.Authorization, 'Bearer sk');
    assert.deepStrictEqual(calls[0].body, { model: 'text-embedding-3-small', input: ['x'] });
});

// ── The vector length (core/embed/outputDimensions.mts) ───────────────────────
// A target that carries a length (a Matryoshka model over the 2000-dimension index
// limit, configured after the decision existed) gets the native vector cut to that
// length and L2-normalised. No `dimensions` field is ever sent: not every host of
// a model supports one. The chain from the decision to the target is in
// outputDimensions.test.js.

/** Answers every input with a native vector of `dim` values. */
function nativeFetch(dim) {
    calls = [];
    global.fetch = async (url, init) => {
        const body = JSON.parse(init.body);
        calls.push({ url: String(url), init, body });
        const data = body.input.map((_, index) => ({ index, embedding: Array.from({ length: dim }, (__, i) => (i + index + 1) / dim) }));
        return new Response(JSON.stringify({ data }), { status: 200 });
    };
}
const l2 = (v) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));
const SCALEWAY = { providerType: 'scaleway', endpoint: 'https://api.scaleway.ai/v1', apiKey: 'k', modelId: 'qwen3-embedding-8b' };

test('a NEW Matryoshka target: no dimensions in the request, every vector cut to 1536 and unit length', async () => {
    nativeFetch(4096);
    target = { ...SCALEWAY, dimensions: 1536 };
    const { vectors } = await dispatchEmbedTexts(Array.from({ length: 20 }, (_, i) => `t${i}`));
    assert.strictEqual(calls.length, 2);
    for (const c of calls) assert.ok(!('dimensions' in c.body), 'the native vector is requested');
    assert.strictEqual(vectors.length, 20);
    for (const v of vectors) {
        assert.strictEqual(v.length, 1536);
        assert.ok(Math.abs(l2(v) - 1) < 1e-9, 'unit norm');
    }
});

test('an EXISTING target of the same model (no stored length) is unchanged: native request, native vectors', async () => {
    nativeFetch(4096);
    target = { ...SCALEWAY, dimensions: null };
    const { vectors } = await dispatchEmbedTexts(['x']);
    assert.deepStrictEqual(calls[0].body, { model: 'qwen3-embedding-8b', input: ['x'] });
    assert.strictEqual(vectors[0].length, 4096);
    assert.strictEqual(vectors[0][0], 1 / 4096, 'not normalised');
});

test('a non-Matryoshka or small model, whose target has no length, keeps its vectors as returned', async () => {
    for (const [modelId, dim] of [['bge-multilingual-gemma2', 3584], ['mistral-embed', 1024]]) {
        nativeFetch(dim);
        target = { ...SCALEWAY, modelId };
        const { vectors } = await dispatchEmbedTexts(['x']);
        assert.ok(!('dimensions' in calls[0].body), modelId);
        assert.strictEqual(vectors[0].length, dim, modelId);
    }
});

// ── Temporary provider failures are waited out ───────────────────────────────
// A 975-page PDF is hundreds of batches; a per-minute quota answers 429 halfway.
// That one batch used to throw the whole document over to the CPU embedder
// (384 dims), which the 1536-dim column then refused.

function scriptedFetch(script) {
    calls = [];
    global.fetch = async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(init.body) });
        const step = script.shift();
        if (step instanceof Error) throw step;
        if (step && step.status !== 200) {
            return new Response('slow down', { status: step.status, headers: step.headers || {} });
        }
        const n = JSON.parse(init.body).input.length;
        return new Response(JSON.stringify({ data: Array.from({ length: n }, (_, index) => ({ index, embedding: [index, 1] })) }), { status: 200 });
    };
}

test('a 429 is retried (Retry-After honoured) and the provider still answers', async () => {
    waits.length = 0;
    scriptedFetch([{ status: 429, headers: { 'retry-after': '3' } }, { status: 503 }, { status: 200 }]);
    target = { providerType: 'openai', endpoint: 'https://api.example.com/v1', apiKey: 'k', modelId: 'text-embedding-3-small' };
    const { vectors, source, providerError } = await dispatchEmbedTexts(['a', 'b']);
    assert.strictEqual(source, 'provider');
    assert.strictEqual(vectors.length, 2);
    assert.strictEqual(calls.length, 3);
    assert.strictEqual(waits[0], 3000, 'Retry-After in seconds becomes the wait');
    assert.strictEqual(providerError, undefined);
});

test('a timeout is retried like a 429', async () => {
    waits.length = 0;
    scriptedFetch([new Error('The operation was aborted due to timeout'), { status: 200 }]);
    target = { providerType: 'openai', endpoint: 'https://api.example.com/v1', apiKey: 'k', modelId: 'm' };
    const { source } = await dispatchEmbedTexts(['a']);
    assert.strictEqual(source, 'provider');
    assert.strictEqual(waits.length, 1);
});

test('a 400 is not retried, and the reason travels with the fallback', async () => {
    waits.length = 0;
    scriptedFetch([{ status: 400 }]);
    target = { providerType: 'openai', providerName: 'OpenAI', endpoint: 'https://api.example.com/v1', apiKey: 'k', modelId: 'm' };
    const res = await dispatchEmbedTexts(['a'], { strict: false }).catch((e) => ({ thrown: e }));
    assert.strictEqual(calls.length, 1, 'a client error is final');
    assert.strictEqual(waits.length, 0);
    assert.match(String(res.providerError), /OpenAI embed 400/);
});

test('strict: a 429 that never clears throws after the retries', async () => {
    waits.length = 0;
    scriptedFetch([{ status: 429 }, { status: 429 }, { status: 429 }, { status: 429 }, { status: 429 }]);
    target = { providerType: 'openai', endpoint: 'https://api.example.com/v1', apiKey: 'k', modelId: 'm' };
    await assert.rejects(dispatchEmbedTexts(['a'], { strict: true }), /embed 429/);
    assert.strictEqual(calls.length, 5);
});

// ── Azure: the same retry on both Azure paths ────────────────────────────────
// Azure OpenAI / AI Foundry deployments have a tokens-per-minute quota and answer
// 429 with Retry-After. A configured Azure provider and the legacy
// azure_openai_embedding_* keys must both wait it out instead of falling to CPU.

test('configured Azure provider: a 429 is waited out, the vectors stay Azure', async () => {
    waits.length = 0;
    scriptedFetch([{ status: 429, headers: { 'retry-after': '7' } }, { status: 200 }]);
    target = { providerType: 'azure', providerName: 'Azure', endpoint: 'https://res.openai.azure.com/', apiKey: 'k', modelId: 'text-embedding-3-small' };
    const { source, vectors } = await dispatchEmbedTexts(['a']);
    assert.strictEqual(source, 'provider');
    assert.strictEqual(vectors.length, 1);
    assert.deepStrictEqual(waits, [7000]);
    assert.ok(calls.every(c => c.url === 'https://res.openai.azure.com/openai/v1/embeddings'));
});

test('legacy Azure config: a 429 is waited out instead of falling to the CPU embedder', async () => {
    waits.length = 0;
    scriptedFetch([{ status: 429 }, { status: 200 }]);
    config.azure_openai_embedding_endpoint = 'https://legacy.openai.azure.com/';
    config.azure_openai_embedding_model = 'text-embedding-3-small';
    secrets.azure_openai_embedding_key = 'lk';
    const { source } = await dispatchEmbedTexts(['q']);
    assert.strictEqual(source, 'azure');
    assert.strictEqual(calls.length, 2);
});

// ── A search is not an ingestion ─────────────────────────────────────────────
// A web search waits for its embeddings: a 429 backoff of tens of seconds, or a
// CPU embedder busy with a document, holds the user's turn. The search passes
// options that fail fast instead, and ranks lexically without the vectors.

/** Swap the CPU embedder for the duration of one test. */
function withCpuEmbed(fake, fn) {
    const p = require.resolve('./cpuEmbed');
    const saved = require.cache[p];
    stub(p, fake);
    return Promise.resolve(fn()).finally(() => { if (saved) require.cache[p] = saved; else delete require.cache[p]; });
}

test('retries: false — a 429 fails at once, no backoff', async () => {
    waits.length = 0;
    scriptedFetch([{ status: 429 }, { status: 200 }]);
    target = { providerType: 'openai', endpoint: 'https://api.example.com/v1', apiKey: 'k', modelId: 'm' };
    await withCpuEmbed({ cpuEmbed: async () => [], cpuEmbedBusy: () => false }, async () => {
        const res = await dispatchEmbedTexts(['a'], { retries: false });
        assert.strictEqual(calls.length, 1);
        assert.strictEqual(waits.length, 0);
        assert.match(String(res.providerError), /embed 429/);
    });
});

test('timeoutMs: the caller\'s time-out per request instead of 30 s', async () => {
    global.fetch = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
    target = { providerType: 'openai', endpoint: 'https://api.example.com/v1', apiKey: 'k', modelId: 'm' };
    const started = Date.now();
    // AbortSignal.timeout does not hold the event loop open; this timer does, until the answer.
    const keepAlive = setTimeout(() => {}, 5000);
    await withCpuEmbed({ cpuEmbed: async () => [], cpuEmbedBusy: () => false }, async () => {
        const res = await dispatchEmbedTexts(['a'], { retries: false, timeoutMs: 50 });
        assert.strictEqual(res.vectors.length, 0);
    }).finally(() => clearTimeout(keepAlive));
    assert.ok(Date.now() - started < 2000);
});

test('parallel: the batches of 16 go out together', async () => {
    let inFlight = 0;
    let most = 0;
    global.fetch = async (url, init) => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise((r) => setTimeout(r, 20));
        inFlight -= 1;
        const n = JSON.parse(init.body).input.length;
        return new Response(JSON.stringify({ data: Array.from({ length: n }, (_, index) => ({ index, embedding: [index, 1] })) }), { status: 200 });
    };
    target = { providerType: 'openai', endpoint: 'https://api.example.com/v1', apiKey: 'k', modelId: 'm' };
    const texts = Array.from({ length: 40 }, (_, i) => `t${i}`);
    const { vectors } = await dispatchEmbedTexts(texts, { parallel: true });
    assert.strictEqual(most, 3);
    assert.deepStrictEqual(vectors.map((v) => v[0]), texts.map((_, i) => i % 16), 'order kept across batches');
});

test('concurrent KB questions queue behind CPU work and expired questions skip inference', async t => {
    const runtime = require.resolve('../llm/transformersRuntime');
    const usage = require.resolve('../llm/cpuPipelineUsage');
    const cpu = require.resolve('./cpuEmbed');
    for (const id of [runtime, usage, cpu]) {
        const saved = require.cache[id];
        t.after(() => { if (saved) require.cache[id] = saved; else delete require.cache[id]; });
    }
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const batches = [];
    const extractor = async batch => {
        batches.push(batch);
        if (batches.length === 1) { started.resolve(); await release.promise; }
        return [[batches.length, 0]];
    };
    delete require.cache[cpu];
    stub(runtime, { loadTransformers: async () => ({ env: {}, pipeline: async () => extractor }) });
    stub(usage, { markUsed() {} });
    const now = Date.now();
    const clock = t.mock.method(Date, 'now', () => now);
    const ingest = dispatchEmbedTexts(['loading']);
    await started.promise;
    const query = (q, ms) => dispatchEmbedTexts([q], { kind: 'query', cpuDeadline: now + ms });
    const pending = [query('期限', 1200), query('verlof', 1200), query('expired', 100)];
    await new Promise(resolve => setImmediate(resolve));
    clock.mock.mockImplementation(() => now + 200);
    release.resolve();
    await ingest;
    const results = await Promise.all(pending);
    assert.deepStrictEqual(results.map(r => r.vectors), [[[2, 0]], [[3, 0]], []]);
    assert.deepStrictEqual(batches, [['passage: loading'], ['query: 期限'], ['query: verlof']]);
});

test('cpu: "idle" — a busy CPU embedder is passed over, an idle one used', async () => {
    let used = 0;
    const cpu = (busy) => ({ cpuEmbed: async (texts) => { used += 1; return texts.map(() => [1, 0]); }, cpuEmbedBusy: () => busy });
    await withCpuEmbed(cpu(true), async () => {
        const res = await dispatchEmbedTexts(['a'], { cpu: 'idle' });
        assert.deepStrictEqual([res.source, res.vectors.length, used], [null, 0, 0]);
    });
    await withCpuEmbed(cpu(false), async () => {
        const res = await dispatchEmbedTexts(['a'], { cpu: 'idle' });
        assert.deepStrictEqual([res.source, used], ['cpu', 1]);
    });
});

test('a legacy Azure failure marks the CPU vectors as fallback for query caches', async () => {
    scriptedFetch([{ status: 503 }]);
    config.azure_openai_embedding_endpoint = 'https://legacy.openai.azure.com/';
    secrets.azure_openai_embedding_key = 'lk';
    await withCpuEmbed({ cpuEmbed: async () => [[0, 1]] }, async () => {
        const result = await dispatchEmbedTexts(['query'], { kind: 'query', retries: false });
        assert.strictEqual(result.source, 'cpu');
        assert.ok(result.providerError);
    });
});
