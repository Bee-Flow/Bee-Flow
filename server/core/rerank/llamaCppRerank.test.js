/**
 * llama.cpp reranker — the contract that matters is SCORE SHAPE.
 *
 * llama.cpp returns raw cross-encoder logits (measured on the demo box: +4.35
 * for a match, -11.02 for a distractor). Everything downstream compares against
 * 0..1 thresholds — knowledgeSearch.js filters at 0.72, notebookKnowledgeSearch
 * at 0.15/0.2/0.25 — so passing logits through would quietly bin every relevant
 * passage scoring between 0 and 0.72 while letting anything above it through.
 * These tests pin the sigmoid.
 *
 * Run: cd server && node --test --test-force-exit core/rerank/llamaCppRerank.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');

// Stub configStore before the module under test requires it.
const stubPath = path.join(__dirname, '..', '..', 'stores', 'configStore.js');
let CONFIG = {};
require.cache[stubPath] = {
    id: stubPath, filename: stubPath, loaded: true,
    exports: { async getConfig(k) { return CONFIG[k]; }, async getSecret() { return null; } },
};

const { rerankLlamaCpp, isEnabled, _internals } = require('./llamaCppRerank');

const ENABLED = { llamacpp_rerank_enabled: true, llamacpp_rerank_url: 'http://stub:8080', llamacpp_rerank_model: 'bge-reranker-v2-m3' };
const endpoints = require('../http/configuredEndpointFetch');
const realFetch = endpoints.fetchConfiguredEndpoint;
// Every test starts with the router reachable: a 'throw' case trips the back-off.
function stubFetch(handler) { _internals.resetBackoff(); endpoints.fetchConfiguredEndpoint = handler; }
function restoreFetch() { endpoints.fetchConfiguredEndpoint = realFetch; }

test('a configured router cannot send passages to a blocked metadata endpoint', async t => {
    CONFIG = { ...ENABLED, llamacpp_rerank_url: 'http://metadata.google.internal' };
    const direct = t.mock.method(global, 'fetch', async () => { throw new Error('unexpected direct request'); });
    const guarded = t.mock.method(endpoints, 'fetchConfiguredEndpoint');
    _internals.resetBackoff();
    try {
        assert.deepStrictEqual(await rerankLlamaCpp('question', ['passage']), []);
        assert.strictEqual(direct.mock.callCount(), 0);
        assert.strictEqual(guarded.mock.callCount(), 1);
        await assert.rejects(guarded.mock.calls[0].result, { code: 'EMETADATAADDRESS' });
    } finally { _internals.resetBackoff(); }
});

test('raw logits become 0..1 scores, ordered best first', async () => {
    CONFIG = { ...ENABLED };
    stubFetch(async () => ({
        ok: true,
        async json() {
            return { results: [
                { index: 1, relevance_score: -11.02 },
                { index: 0, relevance_score: 4.35 },
                { index: 2, relevance_score: 0.0 },
            ] };
        },
    }));
    try {
        const out = await rerankLlamaCpp('q', ['a', 'b', 'c'], 3);
        assert.strictEqual(out.length, 3);
        assert.strictEqual(out[0].index, 0, 'highest logit ranks first');
        assert.ok(out.every(r => r.relevance_score >= 0 && r.relevance_score <= 1),
            'every score must be a 0..1 value, not a logit');
        assert.ok(out[0].relevance_score > 0.98, `+4.35 -> ~0.987, got ${out[0].relevance_score}`);
        assert.ok(out[0].relevance_score >= 0.72,
            'a clear match must survive the knowledgeSearch 0.72 filter');
        assert.ok(out[2].relevance_score < 0.0001, '-11.02 -> ~0.00002');
        // A logit of 0 is the model saying "no idea" — it must land at 0.5,
        // i.e. BELOW the 0.72 filter. Passing the raw 0 through would have been
        // below threshold too, but a logit of 1.0 would have sneaked past it.
        assert.strictEqual(out[1].relevance_score, 0.5, 'logit 0 -> 0.5');
    } finally { restoreFetch(); }
});

test('a logit that would beat the 0.72 filter raw is correctly demoted', async () => {
    // This is the exact bug the sigmoid prevents: a logit of 0.8 is a WEAK
    // match (sigmoid 0.69) but would pass a raw >= 0.72 comparison... and a
    // logit of 0.5 is likewise weak. Without normalisation the filter is
    // meaningless because the scale is wrong.
    CONFIG = { ...ENABLED };
    stubFetch(async () => ({ ok: true, async json() { return { results: [{ index: 0, relevance_score: 0.8 }] }; } }));
    try {
        const [r] = await rerankLlamaCpp('q', ['a'], 1);
        assert.ok(r.relevance_score < 0.72, `weak match must not pass the filter, got ${r.relevance_score}`);
    } finally { restoreFetch(); }
});

test('disabled by default — no network call at all', async () => {
    CONFIG = {};
    let called = false;
    stubFetch(async () => { called = true; throw new Error('should not be reached'); });
    try {
        assert.strictEqual(await isEnabled(), false);
        assert.deepStrictEqual(await rerankLlamaCpp('q', ['a']), []);
        assert.strictEqual(called, false, 'an opt-in feature must not touch the network when off');
    } finally { restoreFetch(); }
});

test('failures return [] so the caller falls through to its next tier', async () => {
    CONFIG = { ...ENABLED };
    for (const mode of ['http', 'throw', 'garbage']) {
        stubFetch(async () => {
            if (mode === 'throw') throw new Error('ECONNREFUSED');
            if (mode === 'http') return { ok: false, status: 503, async text() { return 'no model'; } };
            return { ok: true, async json() { return { nonsense: true }; } };
        });
        const out = await rerankLlamaCpp('q', ['a', 'b']);
        assert.deepStrictEqual(out, [], `${mode} must degrade to [] and never throw`);
    }
    restoreFetch();
});

test('an out-of-range index is dropped, not used to score the wrong row', async () => {
    CONFIG = { ...ENABLED };
    stubFetch(async () => ({
        ok: true,
        async json() { return { results: [{ index: 9, relevance_score: 5 }, { index: 0, relevance_score: 1 }] }; },
    }));
    try {
        const out = await rerankLlamaCpp('q', ['a', 'b'], 2);
        assert.strictEqual(out.length, 1);
        assert.strictEqual(out[0].index, 0);
    } finally { restoreFetch(); }
});

test('top_n never exceeds the document count', async () => {
    CONFIG = { ...ENABLED };
    let sent = null;
    stubFetch(async (_url, opts) => {
        sent = JSON.parse(opts.body);
        return { ok: true, async json() { return { results: [] }; } };
    });
    try {
        await rerankLlamaCpp('q', ['a', 'b'], 50);
        assert.strictEqual(sent.top_n, 2);
        assert.strictEqual(sent.model, 'bge-reranker-v2-m3');
    } finally { restoreFetch(); }
});

test('sigmoid is the standard logistic', () => {
    assert.strictEqual(_internals.sigmoid(0), 0.5);
    assert.ok(_internals.sigmoid(10) > 0.9999);
    assert.ok(_internals.sigmoid(-10) < 0.0001);
});

test('an unreachable router is skipped for the retry window, then tried again', async () => {
    CONFIG = { ...ENABLED };
    const { isAvailable } = require('./llamaCppRerank');
    let calls = 0;
    stubFetch(async () => { calls += 1; throw new Error('fetch failed'); });
    const realNow = Date.now;
    let now = 1_000_000;
    Date.now = () => now;
    try {
        assert.deepStrictEqual(await rerankLlamaCpp('q', ['a']), []);
        assert.strictEqual(calls, 1);
        assert.strictEqual(await isAvailable(), false, 'backing off after a network failure');
        assert.deepStrictEqual(await rerankLlamaCpp('q', ['a']), []);
        assert.strictEqual(calls, 1, 'no request while backing off');
        now += 5 * 60_000;
        assert.strictEqual(await isAvailable(), true, 'tried again after the default 5 minutes');
        await rerankLlamaCpp('q', ['a']);
        assert.strictEqual(calls, 2);
    } finally {
        Date.now = realNow;
        restoreFetch();
    }
});

test('an HTTP error does not back off: the router answered', async () => {
    CONFIG = { ...ENABLED };
    const { isAvailable } = require('./llamaCppRerank');
    stubFetch(async () => ({ ok: false, status: 503, async text() { return 'loading model'; } }));
    await rerankLlamaCpp('q', ['a']);
    assert.strictEqual(await isAvailable(), true);
    restoreFetch();
});

test('LLAMACPP_RERANK_RETRY_MS=0 tries every time', async () => {
    CONFIG = { ...ENABLED };
    const { isAvailable } = require('./llamaCppRerank');
    process.env.LLAMACPP_RERANK_RETRY_MS = '0';
    let calls = 0;
    stubFetch(async () => { calls += 1; throw new Error('fetch failed'); });
    try {
        await rerankLlamaCpp('q', ['a']);
        await rerankLlamaCpp('q', ['a']);
        assert.strictEqual(calls, 2);
        assert.strictEqual(await isAvailable(), true);
    } finally {
        delete process.env.LLAMACPP_RERANK_RETRY_MS;
        restoreFetch();
    }
});
