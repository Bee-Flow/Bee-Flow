'use strict';

/**
 * The CPU web search (integrations/nodeSearchTools.js): Serper and the page
 * fetch are injected, the config store, the inference targets and the
 * embedding chain are stubbed. No network, no model.
 *
 * Run: node --test integrations/nodeSearchTools.test.js
 */

const { test, beforeEach } = require('node:test');
const assert = require('node:assert');

let config = {};
let rerank = { method: 'disabled' };
let embed = null; // (texts, opts) => vectors
const embedCalls = [];
let cleanup = {};
const chatCalls = [];

function stub(rel, exportsObj) {
    const p = require.resolve(rel);
    require.cache[p] = { id: p, filename: p, loaded: true, exports: exportsObj };
}
stub('../stores/configStore', {
    getConfig: async (k) => config[k],
    getSecret: async (k) => (k === 'serper_api_key' ? 'serper-key' : null),
});
stub('../core/llm/webSearchInferenceResolver', { resolveInferenceTargetsWithSecrets: async () => ({ embed: {}, rerank, cleanup }) });
stub('../core/embed/dispatch', {
    dispatchEmbedTexts: async (texts, opts) => { embedCalls.push({ texts, opts }); return { vectors: embed ? embed(texts, opts) : [] }; },
});
stub('../core/providers', {
    getAdapter: () => ({ chat: async (_key, _url, _model, _messages, opts) => { chatCalls.push(opts); return { content: 'Opgeschoond.' }; } }),
});

const log = require('../telemetry/log');
const { executeNodeSearchTool, _internals } = require('./nodeSearchTools');

beforeEach(() => {
    config = {};
    rerank = { method: 'disabled' };
    embed = null;
    embedCalls.length = 0;
    cleanup = {};
    chatCalls.length = 0;
    _internals.cache.clear();
});

const hit = (n, over = {}) => ({ title: `Titel ${n}`, url: `https://site${n}.nl/p`, snippet: `Snippet ${n}`, date: '', position: n, host: `site${n}.nl`, ...over });
const serp = (hits, extra = {}) => async (q) => ({ hits, answer: null, knowledge: null, questions: [], ...extra, asked: q });
const now = () => new Date('2026-12-04T10:00:00Z');
const filler = (n) => Array.from({ length: n }, (_, i) => `Alinea ${i} over iets heel anders, zonder het antwoord.`).join('\n\n');

test('web: the passage that answers the query, not the head of the page', async () => {
    const pageText = `# Arbobesluit\n\n${filler(80)}\n\n## Artikel 38A\n\nDe werkgever zorgt voor voldoende ventilatie op elke werkplek.\n\n${filler(40)}`;
    const fetchPage = async (url) => ({ ok: true, url, status: 200, kind: 'html', capped: false, text: pageText, title: 'Arbobesluit', published: '2025-03-14', siteName: 'Wetten', description: '', modified: '', lang: 'nl', canonical: '' });
    const out = await executeNodeSearchTool('agent_search', { query: 'ventilatie werkplek artikel 38A', fetch_top_n: 1 }, { search: serp([hit(1), hit(2)]), fetchPage, now });
    assert.match(out, /# Search Results for: "ventilatie werkplek artikel 38A"/);
    assert.match(out, /\*\*Searched:\*\* 2026-12-04/);
    assert.match(out, /voldoende ventilatie op elke werkplek/);
    assert.match(out, /\*Wetten · published 2025-03-14\*/);
    assert.match(out, /\[…\]/, 'the cut is marked');
    assert.ok(out.indexOf('Alinea 0 over') === -1 || out.indexOf('Alinea 0 over') > out.indexOf('ventilatie op elke'), 'the head of the page is not what is shown');
    assert.match(out, /### \[2\. Titel 2\]\(https:\/\/site2\.nl\/p\)\n\*site2\.nl\*\n\nSnippet 2/, 'an unfetched hit shows its snippet');
    assert.match(out, /## Sources\n\[1\] \[Titel 1\]\(https:\/\/site1\.nl\/p\)\n\[2\] \[Titel 2\]/);
});

test('the quick answer, the knowledge panel, people also ask, a PDF and a failed fetch', async () => {
    const fetchPage = async (url) => (url.includes('site1')
        ? { ok: true, url, status: 200, kind: 'pdf', capped: false, text: 'Rapport over de begroting 2027.', title: '', published: '', siteName: '', description: '', modified: '', lang: '', canonical: '' }
        : { ok: false, reason: 'timeout' });
    const search = serp([hit(1, { date: 'Nov 30, 2026' }), hit(2)], {
        answer: { title: 'Begroting', text: '€ 450 miljard', url: 'https://rijksoverheid.nl/b' },
        knowledge: { title: 'Rijksbegroting', text: 'Overheidsbegroting', url: '' },
        questions: ['Wat kost de zorg?'],
    });
    const out = await executeNodeSearchTool('agent_search', { query: 'begroting 2027', fetch_top_n: 2 }, { search, fetchPage, now });
    assert.match(out, /## Quick answer \(Google\)\n\n€ 450 miljard\n\nSource: \[Begroting\]\(https:\/\/rijksoverheid\.nl\/b\)/);
    assert.match(out, /## Rijksbegroting \(Google knowledge panel\)/);
    assert.match(out, /\*site1\.nl · Nov 30, 2026 · PDF\*/);
    assert.match(out, /Rapport over de begroting 2027/);
    assert.match(out, /Snippet 2/);
    assert.match(out, /\*\*People also ask:\*\* Wat kost de zorg\?/);
});

test('recency reaches Serper and the header; an unknown period is dropped', async () => {
    let asked = null;
    const search = async (q) => { asked = q; return { hits: [hit(1)], answer: null, knowledge: null, questions: [] }; };
    const out = await executeNodeSearchTool('agent_search', { query: 'nieuws', mode: 'web_fast', recency: 'day' }, { search, now });
    assert.strictEqual(asked.recency, 'day');
    assert.match(out, /\*\*Period:\*\* past 24 hours/);
    await executeNodeSearchTool('agent_search', { query: 'nieuws 2', mode: 'web_fast', recency: 'century' }, { search, now });
    assert.strictEqual(asked.recency, null);
});

test('web_fast fetches no pages; the same search again comes from the cache', async () => {
    let searches = 0;
    let fetches = 0;
    const search = async () => { searches += 1; return { hits: [hit(1)], answer: null, knowledge: null, questions: [] }; };
    const fetchPage = async () => { fetches += 1; return { ok: false, reason: 'http' }; };
    const first = await executeNodeSearchTool('agent_search', { query: 'Prijs goud', mode: 'web_fast' }, { search, fetchPage, now });
    const second = await executeNodeSearchTool('agent_search', { query: 'prijs goud ', mode: 'web_fast' }, { search, fetchPage, now });
    assert.strictEqual(fetches, 0);
    assert.strictEqual(searches, 1);
    assert.strictEqual(second, first);
});

test('no hits: a recoverable error, not an empty success', async () => {
    const out = await executeNodeSearchTool('agent_search', { query: 'xyzzy' }, { search: serp([]), now });
    assert.strictEqual(out.noResults, true);
    assert.match(out.error, /0 results/);
    assert.deepStrictEqual(await executeNodeSearchTool('agent_search', {}, {}), { error: 'query is required' });
    assert.deepStrictEqual(await executeNodeSearchTool('other', { query: 'x' }, {}), { error: 'Unknown search tool: other' });
});

test('a Serper failure is reported as a failed search', async () => {
    const out = await executeNodeSearchTool('agent_search', { query: 'x' }, { search: async () => { throw new Error('Serper 403: quota'); }, now });
    assert.strictEqual(out, 'Search failed: Serper 403: quota');
});

test('cosine rerank, fused with Google\'s order; the query is embedded as a query', async () => {
    rerank = { method: 'cosine' };
    // The third hit is by far the closest to the query; the fusion lifts it, but the
    // fused order still weighs Google's.
    embed = (texts, opts) => texts.map((t) => (opts.kind === 'query' ? [1, 0] : t.includes('Titel 3') ? [1, 0] : [0, 1]));
    const out = await executeNodeSearchTool('agent_search', { query: 'iets', mode: 'web_fast' }, { search: serp([hit(1), hit(2), hit(3)]), now });
    const order = [...out.matchAll(/### \[\d+\. (Titel \d)\]/g)].map((m) => m[1]);
    assert.strictEqual(order[0], 'Titel 1', 'a tie in fused score keeps Google\'s first hit first');
    assert.strictEqual(order[1], 'Titel 3', 'the reranker lifts the closest hit above Google\'s second');
    assert.match(out, /Titel 3\]\(https:\/\/site3\.nl\/p\)\n\*site3\.nl\* \(relevance: 100%\)/);
    assert.ok(embedCalls.some((c) => c.opts.kind === 'query' && c.texts.length === 1));
});

test('one embedding wave per search: the query once, every page\'s passages and every hit in one call, failing fast', async () => {
    rerank = { method: 'cosine' };
    const pageOf = (url) => (url.includes('site2')
        ? `# Prijzen\n\nDe prijs van tulpen is 3 euro per bos.\n\n${filler(20)}`
        : `# Over\n\n${filler(20)}\n\nTulpen bloeien in april.`);
    const fetchPage = async (url) => ({ ok: true, url, status: 200, kind: 'html', capped: false, text: pageOf(url), title: 'T', published: '', siteName: '', description: '', modified: '', lang: 'nl', canonical: '' });
    // The passage about prices is the one that answers; hit 2 carries it.
    embed = (texts, opts) => texts.map((t) => (opts.kind === 'query' || t.includes('prijs van tulpen') ? [1, 0] : [0, 1]));
    const out = await executeNodeSearchTool('agent_search', { query: 'prijs tulpen' }, { search: serp([hit(1), hit(2), hit(3)]), fetchPage, now });
    assert.strictEqual(embedCalls.length, 2, `one query call and one passage call, not ${embedCalls.length}`);
    const [query, passages] = [embedCalls.find((c) => c.opts.kind === 'query'), embedCalls.find((c) => c.opts.kind !== 'query')];
    assert.deepStrictEqual(query.texts, ['prijs tulpen']);
    assert.ok(passages.texts.some((t) => t.includes('prijs van tulpen')), 'page passages are in the call');
    assert.ok(passages.texts.some((t) => t.startsWith('Titel 3\nSnippet 3')), 'the hits are in the same call');
    for (const c of embedCalls) assert.deepStrictEqual([c.opts.retries, c.opts.parallel, c.opts.cpu, c.opts.timeoutMs > 0], [false, true, 'idle', true]);
    const order = [...out.matchAll(/### \[\d+\. (Titel \d)\]/g)].map((m) => m[1]);
    assert.strictEqual(order[0], 'Titel 2', 'the hit whose page answers is lifted');
    assert.match(out, /De prijs van tulpen is 3 euro/);
});

test('without vectors (the embedder busy or failing) the passages are picked by BM25 and the hits keep Google\'s order', async () => {
    rerank = { method: 'cosine' };
    embed = () => [];
    const fetchPage = async (url) => ({ ok: true, url, status: 200, kind: 'html', capped: false, text: `# A\n\n${filler(30)}\n\nDe prijs van tulpen is 3 euro.`, title: 'T', published: '', siteName: '', description: '', modified: '', lang: 'nl', canonical: '' });
    const out = await executeNodeSearchTool('agent_search', { query: 'prijs tulpen' }, { search: serp([hit(1), hit(2), hit(3)]), fetchPage, now });
    const order = [...out.matchAll(/### \[\d+\. (Titel \d)\]/g)].map((m) => m[1]);
    assert.deepStrictEqual(order, ['Titel 1', 'Titel 2', 'Titel 3']);
    assert.match(out, /De prijs van tulpen is 3 euro/);
});

test('passage scoring follows the rerank method; fusion keeps Google\'s order without scores', () => {
    assert.strictEqual(_internals.passageScorer({ rerank: { method: 'disabled' } }), null);
    assert.strictEqual(typeof _internals.passageScorer({ rerank: { method: 'cpu' } }), 'function');
    assert.strictEqual(typeof _internals.passageScorer({}), 'function');
    const plain = [hit(2), hit(1)];
    assert.strictEqual(_internals.fuseWithSearchOrder(plain), plain);
});

test('settings: detail level sets the excerpt budget; bounds on counts', () => {
    const s = (args, defaults = {}) => _internals.searchSettings(args, defaults);
    assert.strictEqual(s({ detail_level: 'basic' }).budget, 700);
    assert.strictEqual(s({}).budget, 2000);
    assert.strictEqual(s({ detail_level: 'highly_detailed' }).budget, 4500);
    assert.strictEqual(s({ max_results: '50' }).maxResults, 10);
    assert.strictEqual(s({ mode: 'web_fast', max_results: '50' }).maxResults, 20);
    assert.strictEqual(s({ fetch_top_n: '9' }).fetchTopN, 5);
    assert.strictEqual(s({ mode: 'web_fast' }).fetchTopN, 0);
    assert.strictEqual(s({}, { web: { max_results: '7', detail_level: 'basic' } }).maxResults, 7);
    assert.strictEqual(s({}).fetchTopN, 2, 'two pages by default, as the tool description says');
});

// ─── Time ────────────────────────────────────────────────────────

/** A page fetch that answers after `ms` (never, for Infinity) unless the search lets go of it first. */
function slowPage(ms, text, seen) {
    return (url, opts) => new Promise((resolve) => {
        seen.push({ url, opts });
        const done = () => resolve({ ok: true, url, status: 200, kind: 'html', capped: false, text, title: 'T', published: '', siteName: '', description: '', modified: '', lang: 'nl', canonical: '' });
        if (Number.isFinite(ms)) setTimeout(done, ms);
        opts.signal?.addEventListener('abort', () => resolve({ ok: false, reason: 'timeout' }), { once: true });
    });
}

test('a slow page does not hold the search: one extra page is asked, the first two that arrive are used', async () => {
    const seen = [];
    const fast = slowPage(5, 'Snel antwoord over tulpen.', seen);
    const never = slowPage(Infinity, 'Nooit.', seen);
    const fetchPage = (url, opts) => (url.includes('site2') ? never : fast)(url, opts);
    const started = Date.now();
    const out = await executeNodeSearchTool('agent_search', { query: 'tulpen' }, { search: serp([hit(1), hit(2), hit(3), hit(4)]), fetchPage, now });
    assert.ok(Date.now() - started < 1000, 'the search does not wait for the slow page');
    assert.deepStrictEqual(seen.map((s) => s.url), ['https://site1.nl/p', 'https://site2.nl/p', 'https://site3.nl/p'], 'top 2 plus one hedge page');
    assert.match(out, /### \[2\. Titel 2\]\(https:\/\/site2\.nl\/p\)\n\*site2\.nl\*\n\nSnippet 2/, 'the slow page falls back to its snippet');
    assert.match(out, /### \[3\. Titel 3\][^\n]*\n[^\n]*\n\nSnel antwoord/, 'the hedge page is read');
    assert.ok(seen.find((s) => s.url.includes('site2')).opts.signal.aborted, 'the slow fetch is let go');
});

test('the search deadline: pages not in by then fall back to their snippets', async () => {
    process.env.WEB_SEARCH_DEADLINE_MS = '120';
    try {
        const seen = [];
        const started = Date.now();
        const out = await executeNodeSearchTool('agent_search', { query: 'tulpen' }, { search: serp([hit(1), hit(2)]), fetchPage: slowPage(Infinity, 'x', seen), now });
        const took = Date.now() - started;
        assert.ok(took >= 100 && took < 1500, `took ${took} ms`);
        assert.match(out, /Snippet 1/);
        assert.match(out, /Snippet 2/);
        assert.ok(seen.every((s) => s.opts.signal.aborted));
    } finally {
        delete process.env.WEB_SEARCH_DEADLINE_MS;
    }
});

test('search fetches read at most 512 KB of a page and 5 MB of a PDF', async () => {
    const seen = [];
    await executeNodeSearchTool('agent_search', { query: 'tulpen', fetch_top_n: 1 }, { search: serp([hit(1)]), fetchPage: slowPage(1, 'x', seen), now });
    assert.strictEqual(seen[0].opts.byteCap, 512 * 1024);
    assert.strictEqual(seen[0].opts.pdfByteCap, 5 * 1024 * 1024);
});

test('one timing line per search: ms per stage and counts, no query text and no hosts', async () => {
    const lines = [];
    const info = log.info;
    log.info = (...a) => { lines.push(a.join(' ')); };
    try {
        const seen = [];
        await executeNodeSearchTool('agent_search', { query: 'geheime vraag' }, { search: serp([hit(1), hit(2), hit(3)]), fetchPage: slowPage(1, 'Tekst.', seen), now });
    } finally {
        log.info = info;
    }
    const timing = lines.filter((l) => l.startsWith('[NodeSearch] timing'));
    assert.strictEqual(timing.length, 1, lines.join('\n'));
    assert.match(timing[0], /serper=\d+ms pages=\d+ms \(ok 2, failed 0, late 1\) rank=\d+ms cleanup=\d+ms pictures=\d+ms \(kept 0\) total=\d+ms/);
    assert.ok(!/geheime|site\d/.test(timing[0]));
});

test('the cleanup model gets a short time-out, so a late cleanup leaves the excerpt', async () => {
    cleanup = { providerId: 'p', modelId: 'm', endpoint: 'https://llm.test/v1', providerType: 'openai' };
    const seen = [];
    const out = await executeNodeSearchTool('agent_search', { query: 'tulpen', fetch_top_n: 1 }, { search: serp([hit(1)]), fetchPage: slowPage(1, 'Tekst over tulpen.', seen), now });
    assert.strictEqual(chatCalls.length, 1);
    assert.strictEqual(chatCalls[0].timeoutMs, 4000);
    assert.match(out, /Opgeschoond\./);
});

test('the same search twice at once runs once', async () => {
    let searches = 0;
    const search = async () => { searches += 1; await new Promise((r) => setTimeout(r, 20)); return { hits: [hit(1)], answer: null, knowledge: null, questions: [] }; };
    const [a, b] = await Promise.all([
        executeNodeSearchTool('agent_search', { query: 'tulpen', mode: 'web_fast' }, { search, now }),
        executeNodeSearchTool('agent_search', { query: 'Tulpen', mode: 'web_fast' }, { search, now }),
    ]);
    assert.strictEqual(searches, 1);
    assert.strictEqual(a, b);
});

// ─── Pictures ────────────────────────────────────────────────────

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

function pictureDeps(bodyFor) {
    const asked = [];
    const fetchImpl = async (url) => {
        asked.push(url);
        const bytes = bodyFor(url);
        let sent = false;
        return {
            ok: true, status: 200, headers: { get: () => null },
            body: { getReader: () => ({ read: async () => (sent ? { done: true } : (sent = true, { done: false, value: bytes })), cancel: async () => {} }) },
        };
    };
    const storage = {
        isAvailable: () => true,
        buildKey: (u, c, f) => `users/${u}/${c}/${f}`,
        headFile: async () => { throw new Error('none'); },
        uploadFile: async () => {},
        buildProxyUrl: (k) => `/api/storage/file/${k}`,
    };
    return { asked, imageDeps: { fetchImpl, storage, measure: async () => ({ width: 800, height: 600 }) } };
}

test('web: Google\'s picture of a hit, else its page\'s og:image, kept for the member; an SVG is left out', async () => {
    const { asked, imageDeps } = pictureDeps((url) => (url.includes('svg') ? SVG : PNG));
    const fetchPage = async (url) => ({ ok: true, url, status: 200, kind: 'html', capped: false, text: 'Tekst over tulpen.', title: 'T', published: '', siteName: '', description: '', modified: '', lang: 'nl', canonical: '',
        image: url.includes('site2') ? 'https://site2.nl/og.png' : url.includes('site3') ? 'https://site3.nl/logo.svg' : '' });
    const search = serp([hit(1, { image: 'https://img.google.test/1.png' }), hit(2, { image: '' }), hit(3, { image: '' })],
        { knowledge: { title: 'Tulp', text: 'Bloem', url: '', image: 'https://kg.test/tulp.png' } });
    const out = await executeNodeSearchTool('agent_search', { query: 'tulpen', fetch_top_n: 3 }, { search, fetchPage, now, imageOwner: { userId: 'u9' }, imageDeps });
    assert.deepStrictEqual(asked.sort(), ['https://img.google.test/1.png', 'https://kg.test/tulp.png', 'https://site2.nl/og.png', 'https://site3.nl/logo.svg']);
    const lines = out.split('\n').filter((l) => l.startsWith('Image: '));
    assert.strictEqual(lines.length, 3, 'knowledge panel, hit 1 (Google), hit 2 (og:image); not the SVG');
    assert.match(lines[0], /^Image: \/api\/storage\/file\/users\/u9\/images\/web-[0-9a-f]{40}\.png \(800×600, 1 KB, from kg\.test\)$/);
    assert.match(out, /### \[1\. Titel 1\]\(https:\/\/site1\.nl\/p\)\n(?:.*\n)?Image: \/api\/storage\/file\/users\/u9\/.* from img\.google\.test\)/);
    assert.ok(!out.includes('https://img.google.test'), 'no third-party picture address in the answer');
    assert.match(out, /Bee Flow copies of the pictures/);
});

test('web: no member or an incognito turn gives no pictures and no picture address; web_fast keeps its pictures for the card only', async () => {
    for (const imageOwner of [null, { userId: 'u9', incognito: true }]) {
        _internals.cache.clear();
        const { asked, imageDeps } = pictureDeps(() => PNG);
        const out = await executeNodeSearchTool('agent_search', { query: 'tulpen', fetch_top_n: 1 }, {
            search: serp([hit(1, { image: 'https://img.google.test/1.png' })]), fetchPage: async () => null, now, imageOwner, imageDeps,
        });
        assert.strictEqual(asked.length, 0);
        assert.ok(!out.includes('Image:') && !out.includes('img.google.test'));
    }
    const { imageDeps } = pictureDeps(() => PNG);
    const updates = [];
    const out = await executeNodeSearchTool('agent_search', { query: 'tulpen snel', mode: 'web_fast' }, {
        search: serp([hit(1, { image: 'https://img.google.test/1.png' })]), now, imageOwner: { userId: 'u9' }, imageDeps,
        onResults: (_card, later) => { if (later) updates.push(later); },
    });
    assert.ok(!out.includes('Image:') && !out.includes('img.google.test'), 'the model reads no picture in a quick lookup');
    assert.strictEqual(updates.length, 1);
    const updated = await updates[0];
    assert.match(updated.sources[0].image.url, /^\/api\/storage\/file\/users\/u9\/images\/web-/, 'the card gets the picture');
});

test('the answer cache is per member when pictures are kept', async () => {
    const { imageDeps } = pictureDeps(() => PNG);
    const search = serp([hit(1, { image: 'https://img.google.test/1.png' })]);
    const a = await executeNodeSearchTool('agent_search', { query: 'tulpen', fetch_top_n: 1 }, { search, fetchPage: async () => null, now, imageOwner: { userId: 'ua' }, imageDeps });
    const b = await executeNodeSearchTool('agent_search', { query: 'tulpen', fetch_top_n: 1 }, { search, fetchPage: async () => null, now, imageOwner: { userId: 'ub' }, imageDeps });
    assert.match(a, /users\/ua\//);
    assert.match(b, /users\/ub\//);
    assert.ok(!b.includes('users/ua/'));
});

test('a slow picture does not hold the answer once the text is ready', async () => {
    const { imageDeps } = pictureDeps(() => PNG);
    const fastFetch = imageDeps.fetchImpl;
    imageDeps.fetchImpl = (url, init) => (url.includes('slow')
        ? new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' }))))
        : fastFetch(url, init));
    const search = serp([hit(1, { image: 'https://slow.test/1.png' }), hit(2, { image: 'https://img.google.test/2.png' })]);
    const started = Date.now();
    const out = await executeNodeSearchTool('agent_search', { query: 'tulpen', fetch_top_n: 1 }, { search, fetchPage: async () => null, now, imageOwner: { userId: 'u9' }, imageDeps });
    const took = Date.now() - started;
    assert.ok(took < 1500, `took ${took} ms: the answer waits a short grace for pictures, not their whole budget`);
    assert.match(out, /from img\.google\.test\)/, 'the fast picture is kept');
    assert.ok(!out.includes('slow.test'));
});

test('the result note asks for the sources that were given, inline or as the links of a card', () => {
    const out = _internals.formatResults({
        query: 'nieuws', settings: { searchMode: 'web', budget: 500 }, serp: { questions: [] }, today: '2026-12-07',
        results: [{ title: 'Storm', url: 'https://news.example/storm', snippet: 'Storm.' }],
    });
    assert.match(out, /Only cite URLs listed above\. Never invent URLs\./);
    assert.match(out, /Cite inline like \[Source Title\]\(url\), or as the links of a card when you show the results as one\./);
});

// ─── The web results card (core/webSearch/searchCard.mts) ───────

test('onResults gets the card of the search; the markdown the model reads is the same as without it', async () => {
    const { imageDeps } = pictureDeps(() => PNG);
    const search = serp([hit(1, { image: 'https://img.google.test/1.png', date: '3 days ago' }), hit(2)]);
    const plain = await executeNodeSearchTool('agent_search', { query: 'tulpen kaart', fetch_top_n: 1 }, { search, fetchPage: async () => null, now, imageOwner: { userId: 'u9' }, imageDeps });
    _internals.cache.clear();
    const cards = [];
    const out = await executeNodeSearchTool('agent_search', { query: 'tulpen kaart', fetch_top_n: 1 }, {
        search, fetchPage: async () => null, now, imageOwner: { userId: 'u9' }, imageDeps, onResults: (card) => cards.push(card),
    });
    assert.strictEqual(out, plain, 'the model reads byte for byte what it read before');
    assert.strictEqual(cards.length, 1);
    const [card] = cards;
    assert.strictEqual(card.query, 'tulpen kaart');
    assert.strictEqual(card.mode, 'web');
    assert.deepStrictEqual(card.sources.map((s) => s.url), ['https://site1.nl/p', 'https://site2.nl/p']);
    assert.strictEqual(card.sources[0].date, '2026-12-01');
    assert.match(card.sources[0].image.url, /^\/api\/storage\/file\/users\/u9\/images\/web-[0-9a-f]{40}\.png$/);
    assert.ok(!JSON.stringify(card).includes('img.google.test'));
});

test('a cached search and the same search under way deliver the card too', async () => {
    const search = async () => { await new Promise((r) => setTimeout(r, 20)); return { hits: [hit(1)], answer: null, knowledge: null, questions: [] }; };
    const cards = [];
    const onResults = (card) => cards.push(card);
    await Promise.all([
        executeNodeSearchTool('agent_search', { query: 'rozen', mode: 'web_fast' }, { search, now, onResults }),
        executeNodeSearchTool('agent_search', { query: 'Rozen', mode: 'web_fast' }, { search, now, onResults }),
    ]);
    assert.strictEqual(cards.length, 2, 'the waiting call gets the card of the search it waited for');
    await executeNodeSearchTool('agent_search', { query: 'rozen', mode: 'web_fast' }, { search, now, onResults });
    assert.strictEqual(cards.length, 3, 'a cache hit delivers the card');
    assert.strictEqual(cards[2].mode, 'web_fast');
});

test('no hits or a failed search never calls onResults', async () => {
    const cards = [];
    const onResults = (card) => cards.push(card);
    await executeNodeSearchTool('agent_search', { query: 'niks' }, { search: serp([]), now, onResults });
    await executeNodeSearchTool('agent_search', { query: 'kapot' }, { search: async () => { throw new Error('quota'); }, now, onResults });
    assert.strictEqual(cards.length, 0);
});

// ─── Pictures after the text (core/webSearch/latePictures.mts) ───

/** Page heads naming an og:image for the hits in `withImage`. */
function headFetchFor(withImage) {
    const asked = [];
    const headFetch = async (url) => {
        asked.push(url);
        const og = withImage.some((w) => url.includes(w)) ? `<meta property="og:image" content="https://cdn.test${new URL(url).host}.png">` : '';
        let sent = false;
        const bytes = Buffer.from(`<html><head>${og}</head><body>tekst</body></html>`);
        return {
            ok: true, status: 200, url, headers: { get: () => 'text/html' },
            body: { getReader: () => ({ read: async () => (sent ? { done: true } : (sent = true, { done: false, value: bytes })), cancel: async () => {} }), cancel: async () => {} },
        };
    };
    return { asked, headFetch };
}

test('a hit whose page is not read gets its page head\'s picture on the card after the text; the text the model reads is unchanged', async () => {
    const { imageDeps } = pictureDeps(() => PNG);
    const { asked, headFetch } = headFetchFor(['site3', 'site4']);
    const search = serp([hit(1, { image: 'https://img.google.test/1.png' }), hit(2), hit(3), hit(4), hit(5, { image: 'https://img.google.test/5.png' })]);
    const fetchPage = async (url) => ({ ok: true, url, status: 200, kind: 'html', capped: false, text: 'Tekst.', title: 'T', published: '', siteName: '', description: '', modified: '', lang: 'nl', canonical: '', image: '' });
    const args = { query: 'ai nieuws', fetch_top_n: 1 };
    const plain = await executeNodeSearchTool('agent_search', args, { search, fetchPage, now, imageOwner: { userId: 'u9' }, imageDeps: { ...imageDeps, headFetch: async () => { throw new Error('none'); } } });
    _internals.cache.clear();
    const sent = [];
    const updates = [];
    const out = await executeNodeSearchTool('agent_search', args, {
        search, fetchPage, now, imageOwner: { userId: 'u9' }, imageDeps: { ...imageDeps, headFetch },
        onResults: (card, later) => { sent.push(card); if (later) updates.push(later); },
    });
    assert.strictEqual(out, plain, 'the model reads byte for byte the same text');
    assert.ok(!out.includes('cdn.test'));
    assert.deepStrictEqual(asked.sort(), ['https://site2.nl/p', 'https://site3.nl/p', 'https://site4.nl/p'],
        'only the hits whose page was not read (the spare page included) and that have no picture of Google\'s');
    assert.strictEqual(sent.length, 1);
    assert.deepStrictEqual(sent[0].sources.map((x) => Boolean(x.image)), [true, false, false, false, true]);
    assert.strictEqual(updates.length, 1);
    const updated = await updates[0];
    assert.deepStrictEqual(updated.sources.map((x) => Boolean(x.image)), [true, false, true, true, true]);
    for (const x of updated.sources.filter((y) => y.image)) assert.match(x.image.url, /^\/api\/storage\/file\/users\/u9\/images\/web-[0-9a-f]{40}\.png$/);
    assert.ok(!JSON.stringify(updated).includes('cdn.test'), 'never a third-party address on the card');
    const cards = [];
    await executeNodeSearchTool('agent_search', args, { search, fetchPage, now, imageOwner: { userId: 'u9' }, imageDeps, onResults: (card) => cards.push(card) });
    assert.deepStrictEqual(cards[0].sources.map((x) => Boolean(x.image)), [true, false, true, true, true], 'the cached card has the late pictures');
});

test('a picture still on its way when the text is ready reaches the card in the update, not the text', async () => {
    const { imageDeps } = pictureDeps(() => PNG);
    const fast = imageDeps.fetchImpl;
    imageDeps.fetchImpl = async (url, init) => {
        if (url.includes('slowish')) await new Promise((r) => setTimeout(r, 500));
        return fast(url, init);
    };
    const search = serp([hit(1, { image: 'https://slowish.test/1.png' }), hit(2, { image: 'https://img.google.test/2.png' })]);
    const updates = [];
    const out = await executeNodeSearchTool('agent_search', { query: 'tulpen laat', fetch_top_n: 1 }, {
        search, fetchPage: async () => null, now, imageOwner: { userId: 'u9' }, imageDeps, onResults: (_card, later) => updates.push(later),
    });
    assert.ok(!out.includes('slowish'));
    assert.strictEqual(out.split('\n').filter((l) => l.startsWith('Image: ')).length, 1);
    const updated = await updates[0];
    assert.ok(updated.sources[0].image, 'the late picture is on the card');
});

test('the timing line of a search with late pictures comes once they are in, with their counts and time', async () => {
    const lines = [];
    const info = log.info;
    log.info = (...a) => { lines.push(a.join(' ')); };
    try {
        const { imageDeps } = pictureDeps(() => PNG);
        const { headFetch } = headFetchFor(['site3']);
        const updates = [];
        await executeNodeSearchTool('agent_search', { query: 'geheime vraag', fetch_top_n: 1 }, {
            search: serp([hit(1), hit(2), hit(3)]), fetchPage: async () => null, now, imageOwner: { userId: 'u9' }, imageDeps: { ...imageDeps, headFetch },
            onResults: (_card, later) => updates.push(later),
        });
        await updates[0];
    } finally {
        log.info = info;
    }
    const timing = lines.filter((l) => l.startsWith('[NodeSearch] timing'));
    assert.strictEqual(timing.length, 1, lines.join('\n'));
    assert.match(timing[0], /pictures=\d+ms \(kept 0\) total=\d+ms late pictures=\d+ms \(heads read 3, found 1, kept 1\)$/);
    assert.ok(!/geheime|site\d/.test(timing[0]));
});
