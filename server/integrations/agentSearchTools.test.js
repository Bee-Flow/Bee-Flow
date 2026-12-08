// @typecheck
/**
 * agentSearchTools: a failed search is an `{ error }` object (so every tool
 * loop counts it as a failed call, not as a successful answer), and the time
 * one request may take comes from AGENT_SEARCH_TIMEOUT_MS.
 *
 * Run: cd server && node --test integrations/agentSearchTools.test.js
 */

'use strict';

const { test, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert');

// The tool calls configStore through its exports object, so the two lookups
// are replaced on the real module for this file and put back afterwards.
const configStore = require('../stores/configStore');
const realConfig = { getConfig: configStore.getConfig, getSecret: configStore.getSecret };
configStore.getConfig = async (/** @type {string} */ key) => (key === 'agent_search_url' ? 'https://search.example.test' : null);
configStore.getSecret = async () => null;
after(() => { configStore.getConfig = realConfig.getConfig; configStore.getSecret = realConfig.getSecret; });

const { executeAgentSearchTool, searchTimeoutMs } = require('./agentSearchTools');
const { createIconMemo } = require('../core/webSearch/siteIcons.mts');
const { isToolErrorResult } = require('../core/automationRunner/shared');

const realFetch = globalThis.fetch;
const savedEnv = { url: process.env.SEARCH_SERVICE_URL, timeout: process.env.AGENT_SEARCH_TIMEOUT_MS };
/** @type {Array<{ url: string, init: any }>} */
let fetches = [];

/**
 * A fetch that never answers on its own: only the request's signal ends it.
 * The timeout's own timer does not hold the event loop open, so a ref'd one
 * stands in for the socket a real request would keep open.
 */
function hangingFetch(/** @type {any} */ url, /** @type {any} */ init) {
    fetches.push({ url: String(url), init });
    return new Promise((_resolve, reject) => {
        const socket = setTimeout(() => reject(new Error('the signal never fired')), 5000);
        if (init && init.signal) {
            init.signal.addEventListener('abort', () => { clearTimeout(socket); reject(init.signal.reason); });
        }
    });
}

/** @param {string|undefined} v @param {string} key */
const setEnv = (key, v) => { if (v === undefined) delete process.env[key]; else process.env[key] = v; };

beforeEach(() => {
    fetches = [];
    delete process.env.SEARCH_SERVICE_URL;
    delete process.env.AGENT_SEARCH_TIMEOUT_MS;
});
afterEach(() => {
    globalThis.fetch = realFetch;
    setEnv('SEARCH_SERVICE_URL', savedEnv.url);
    setEnv('AGENT_SEARCH_TIMEOUT_MS', savedEnv.timeout);
});

test('AGENT_SEARCH_TIMEOUT_MS: default 30 s, a number overrides it, 0 means no timeout, junk keeps the default', () => {
    assert.strictEqual(searchTimeoutMs(), 30000);
    process.env.AGENT_SEARCH_TIMEOUT_MS = '45000';
    assert.strictEqual(searchTimeoutMs(), 45000);
    process.env.AGENT_SEARCH_TIMEOUT_MS = '0';
    assert.strictEqual(searchTimeoutMs(), 0);
    process.env.AGENT_SEARCH_TIMEOUT_MS = 'soon';
    assert.strictEqual(searchTimeoutMs(), 30000);
    process.env.AGENT_SEARCH_TIMEOUT_MS = '-5';
    assert.strictEqual(searchTimeoutMs(), 30000);
});

test('a search that times out is an { error } object that names the timeout', async () => {
    process.env.AGENT_SEARCH_TIMEOUT_MS = '20';
    globalThis.fetch = /** @type {any} */ (hangingFetch);
    const r = await executeAgentSearchTool('agent_search', { query: 'weer Amsterdam' });
    assert.deepStrictEqual(r, { error: 'Search failed: timeout after 20 ms' });
    assert.ok(isToolErrorResult(r), 'a tool loop must count it as a failed call');
    assert.strictEqual(fetches[0].url, 'https://search.example.test/tools/search');
});

test('the timeout is rounded to seconds in the message', async () => {
    process.env.AGENT_SEARCH_TIMEOUT_MS = '1500';
    globalThis.fetch = /** @type {any} */ (async (_url, init) => {
        fetches.push({ url: String(_url), init });
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
    });
    const r = await executeAgentSearchTool('agent_search', { query: 'weer Amsterdam' });
    assert.deepStrictEqual(r, { error: 'Search failed: timeout after 2 s' });
});

test('with AGENT_SEARCH_TIMEOUT_MS=0 the request carries no timeout signal', async () => {
    process.env.AGENT_SEARCH_TIMEOUT_MS = '0';
    globalThis.fetch = /** @type {any} */ (async (url, init) => {
        fetches.push({ url: String(url), init });
        return new Response(JSON.stringify({ results: [{ title: 'Weer', url: 'https://example.nl/weer', markdown: 'Zonnig' }] }), { status: 200 });
    });
    const r = await executeAgentSearchTool('agent_search', { query: 'weer Amsterdam' });
    assert.strictEqual(fetches[0].init.signal, undefined);
    assert.strictEqual(typeof r, 'string');
    assert.match(String(r), /Zonnig/);
});

test('an HTTP error from the service is an { error } object too', async () => {
    globalThis.fetch = /** @type {any} */ (async (url, init) => {
        fetches.push({ url: String(url), init });
        return new Response('upstream down', { status: 502 });
    });
    const r = await executeAgentSearchTool('agent_search', { query: 'weer Amsterdam' });
    assert.ok(isToolErrorResult(r));
    assert.match(/** @type {any} */ (r).error, /^Search failed: Agent Search API error \(502\)/);
    assert.ok(fetches[0].init.signal, 'the default timeout is on');
});

test("the service's answer box, dates and related questions reach the model; recency goes as a header", async () => {
    /** @type {any} */
    let seen = null;
    globalThis.fetch = /** @type {any} */ (async (/** @type {any} */ url, /** @type {any} */ init) => {
        seen = { url: String(url), init };
        return {
            ok: true, status: 200,
            json: async () => ({
                mode_used: 'web',
                answer: { title: 'Population', text: '17.9 million', url: 'https://cbs.example/nl' },
                related_questions: ['How fast does it grow?'],
                results: [{ title: 'CBS', url: 'https://cbs.example/nl', score: 0.9, markdown: 'The passage', metadata: { site: 'cbs.example', published: '2026-11-02', kind: 'pdf' } }],
            }),
            text: async () => '',
        };
    });
    const out = String(await executeAgentSearchTool('agent_search', { query: 'population nl', recency: 'month' }));
    assert.strictEqual(seen.init.headers['X-Search-Recency'], 'month');
    assert.ok(!JSON.parse(seen.init.body).recency, 'not in the body: the hosted service forbids unknown keys');
    assert.match(out, /\*\*Quick answer \(Google\): Population\*\*/);
    assert.match(out, /17\.9 million/);
    assert.match(out, /\*cbs\.example · 2026-11-02 · PDF\*/);
    assert.match(out, /People also ask:\*\* How fast does it grow\?/);
});

test('an unknown recency is not forwarded', async () => {
    /** @type {any} */
    let seen = null;
    globalThis.fetch = /** @type {any} */ (async (/** @type {any} */ url, /** @type {any} */ init) => {
        seen = init;
        return { ok: true, status: 200, json: async () => ({ results: [{ title: 'x', url: 'https://x.example', markdown: 'y' }] }), text: async () => '' };
    });
    await executeAgentSearchTool('agent_search', { query: 'q', recency: 'decade' });
    assert.strictEqual(seen.headers['X-Search-Recency'], undefined);
});

/** A fetch answering a picture, for the downloads. @param {Buffer} bytes */
function pictureFetch(bytes) {
    /** @type {string[]} */
    const asked = [];
    const fetchImpl = async (/** @type {string} */ url) => {
        asked.push(url);
        let sent = false;
        return /** @type {any} */ ({
            ok: true, status: 200, headers: { get: () => null },
            body: { getReader: () => ({ read: async () => (sent ? { done: true } : (sent = true, { done: false, value: bytes })), cancel: async () => {} }) },
        });
    };
    return { fetchImpl, asked };
}

function memoryStorage() {
    return {
        isAvailable: () => true,
        buildKey: (/** @type {string} */ u, /** @type {string} */ c, /** @type {string} */ f) => `users/${u}/${c}/${f}`,
        headFile: async () => { throw new Error('none'); },
        uploadFile: async () => {},
        buildProxyUrl: (/** @type {string} */ k) => `/api/storage/file/${k}`,
    };
}

test('the service path: a hit\'s picture (image or metadata.image) is downloaded for the member and named by its own address', async () => {
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    globalThis.fetch = /** @type {any} */ (async () => ({
        ok: true, status: 200, text: async () => '',
        json: async () => ({
            mode_used: 'web',
            knowledge: { title: 'Tulp', text: 'A flower.', image: 'https://kg.test/tulp.png' },
            results: [
                { title: 'A', url: 'https://a.example/', markdown: 'a', image: 'https://img.a.example/a.png' },
                { title: 'B', url: 'https://b.example/', markdown: 'b', metadata: { image: { url: 'https://img.b.example/b.png' } } },
                { title: 'C', url: 'https://c.example/', markdown: 'c', image: 'http://img.c.example/c.png' },
            ],
        }),
    }));
    const { fetchImpl, asked } = pictureFetch(PNG);
    const imageDeps = { fetchImpl, storage: memoryStorage(), measure: async () => null };
    const out = String(await executeAgentSearchTool('agent_search', { query: 'tulp' }, { imageOwner: { userId: 'u7' }, imageDeps }));
    assert.deepStrictEqual(asked.sort(), ['https://img.a.example/a.png', 'https://img.b.example/b.png', 'https://kg.test/tulp.png']);
    const lines = out.split('\n').filter((l) => l.startsWith('Image: '));
    assert.strictEqual(lines.length, 3);
    for (const l of lines) assert.match(l, /^Image: \/api\/storage\/file\/users\/u7\/images\/web-[0-9a-f]{40}\.png \(1 KB, from (img\.a\.example|img\.b\.example|kg\.test)\)$/);
    assert.ok(!out.includes('https://img.a.example'), 'the third-party picture address is not in the answer');
    assert.match(out, /Bee Flow copies of the pictures/);

    const { fetchImpl: none, asked: noneAsked } = pictureFetch(PNG);
    const incognito = String(await executeAgentSearchTool('agent_search', { query: 'tulp' }, { imageOwner: { userId: 'u7', incognito: true }, imageDeps: { ...imageDeps, fetchImpl: none } }));
    assert.strictEqual(noneAsked.length, 0);
    assert.ok(!incognito.includes('Image:'));
    const anonymous = String(await executeAgentSearchTool('agent_search', { query: 'tulp' }));
    assert.ok(!anonymous.includes('Image:') && !anonymous.includes('img.a.example'));
});

test('the citation rules: the link after its claim with the site name, no list of sources at the end, a card carries its own links', () => {
    const { AGENT_SEARCH_TOOLS } = require('./agentSearchTools');
    const description = AGENT_SEARCH_TOOLS[0].function.description;
    assert.match(description, /NEVER invent URLs/);
    assert.match(description, /Put the link of the source directly after the claim it supports, as a markdown link whose text is the site name/);
    assert.match(description, /Do not end the answer with a list of sources: the sources are shown under the answer/);
    assert.match(description, /When you show the results as a card, the links go in the card/);
    assert.doesNotMatch(description, /End with a "\*\*Sources\*\*" section/);
});

test('the citation example is a fact from an article, not the weather answered as one sentence', () => {
    const { AGENT_SEARCH_TOOLS } = require('./agentSearchTools');
    const description = AGENT_SEARCH_TOOLS[0].function.description;
    const example = description.split('\n').find((/** @type {string} */ line) => line.includes('directly after the claim it supports'));
    assert.ok(example);
    assert.doesNotMatch(example, /°C|weer|weather/i);
    assert.match(example, /\(\[Rijksoverheid\]\(https:\/\//);
});

test('the tool the model sees: a query, further queries, web or images and a period; nothing about the depth of a search', () => {
    const { AGENT_SEARCH_TOOLS } = require('./agentSearchTools');
    const { description, parameters } = AGENT_SEARCH_TOOLS[0].function;
    assert.deepStrictEqual(Object.keys(parameters.properties), ['query', 'queries', 'mode', 'recency']);
    assert.deepStrictEqual(/** @type {any} */ (parameters.properties).queries.type, 'array');
    assert.deepStrictEqual(/** @type {any} */ (parameters.properties).queries.items, { type: 'string' });
    assert.deepStrictEqual(/** @type {any} */ (parameters.properties).mode.enum, ['web', 'images']);
    // Automations check a stored search step against this list, and a tool without a required argument is offered
    // as something to watch: the query stays required.
    assert.deepStrictEqual(parameters.required, ['query']);
    assert.doesNotMatch(JSON.stringify(AGENT_SEARCH_TOOLS[0]), /web_fast|detail_level|fetch_top_n|max_results|DETAIL LEVEL|MODE SELECTION/);
    assert.match(description, /ONE CALL PER QUESTION/);
    assert.match(description, /up to 3 more/);
});

/** A search service that answers every query with one hit named after it, and records the requests. */
function serviceFetch(/** @type {{ fail?: string, empty?: string, delay?: number }} */ { fail, empty, delay = 0 } = {}) {
    /** @type {Array<{ body: any, headers: Record<string, string>, at: number }>} */
    const requests = [];
    globalThis.fetch = /** @type {any} */ (async (/** @type {any} */ _url, /** @type {any} */ init) => {
        const body = JSON.parse(init.body);
        requests.push({ body, headers: init.headers, at: Date.now() });
        if (delay) await new Promise((r) => setTimeout(r, delay));
        if (body.query === fail) return new Response('upstream down', { status: 502 });
        const results = body.query === empty ? [] : [{ title: `Over ${body.query}`, url: `https://${body.query}.example/`, markdown: `Tekst over ${body.query}.` }];
        return { ok: true, status: 200, text: async () => '', json: async () => ({ mode_used: body.mode, results, related_questions: [`Vraag over ${body.query}?`] }) };
    });
    return requests;
}

test('the service path searches as deep as the server says: 8 results, 4 pages, 3000 characters; old arguments are ignored', async () => {
    const requests = serviceFetch();
    await executeAgentSearchTool('agent_search', { query: 'tulpen', mode: 'web_fast', max_results: '3', fetch_top_n: '1', detail_level: 'basic' });
    assert.deepStrictEqual(requests[0].body, {
        query: 'tulpen', mode: 'web', web: { max_results: 8, fetch_top_n: 4 },
        response: { include_citations: true, max_tokens_markdown: 3000, detail_level: 'detailed' },
    });
    process.env.WEB_SEARCH_DEFAULT_RESULTS = '6';
    process.env.WEB_SEARCH_DEFAULT_PAGES = '2';
    process.env.WEB_SEARCH_DEFAULT_PAGE_CHARS = '1200';
    try {
        await executeAgentSearchTool('agent_search', { query: 'rozen' });
        assert.deepStrictEqual([requests[1].body.web, requests[1].body.response.max_tokens_markdown], [{ max_results: 6, fetch_top_n: 2 }, 1200]);
    } finally {
        for (const name of ['WEB_SEARCH_DEFAULT_RESULTS', 'WEB_SEARCH_DEFAULT_PAGES', 'WEB_SEARCH_DEFAULT_PAGE_CHARS']) delete process.env[name];
    }
});

test('the service path: the administrator\'s stored defaults apply, the quick mode included; a depth in the call only deepens', async () => {
    const requests = serviceFetch();
    const stored = configStore.getConfig;
    /** @type {any} */
    let defaults = { mode: 'web', web: { max_results: 5, fetch_top_n: 2, max_tokens_markdown: 1500, detail_level: 'basic' } };
    configStore.getConfig = async (/** @type {string} */ key) => (key === 'agent_search_defaults' ? defaults : stored(key));
    try {
        await executeAgentSearchTool('agent_search', { query: 'tulpen', mode: 'web', max_results: 3, fetch_top_n: 1 });
        assert.deepStrictEqual(requests[0].body.web, { max_results: 5, fetch_top_n: 2 });
        assert.deepStrictEqual(requests[0].body.response, { include_citations: true, max_tokens_markdown: 1500, detail_level: 'basic' });
        // A depth pinned on an agent or a saved step is a minimum.
        await executeAgentSearchTool('agent_search', { query: 'narcissen', max_results: 10, fetch_top_n: '4', detail_level: 'highly_detailed' });
        assert.deepStrictEqual([requests[1].body.web, requests[1].body.response.detail_level], [{ max_results: 10, fetch_top_n: 4 }, 'highly_detailed']);
        defaults = { mode: 'web_fast', web_fast: { max_results: 12 } };
        await executeAgentSearchTool('agent_search', { query: 'rozen', mode: 'web', fetch_top_n: 5 });
        assert.deepStrictEqual([requests[2].body.mode, requests[2].body.web, requests[2].body.response.max_tokens_markdown], ['web_fast', { max_results: 12, fetch_top_n: 1 }, 1500]);
    } finally {
        configStore.getConfig = stored;
    }
});

test('the service path: several queries are asked at the same time and answered as one result, numbered on, with one list of sources', async () => {
    const requests = serviceFetch({ delay: 40 });
    /** @type {any[]} */
    const cards = [];
    const started = Date.now();
    const out = String(await executeAgentSearchTool('agent_search', { query: 'tulpen', queries: ['rozen', 'anjers'], recency: 'week' }, { onResults: (/** @type {any} */ c) => cards.push(c) }));
    assert.ok(Date.now() - started < 400, 'not one after the other');
    assert.deepStrictEqual(requests.map((r) => r.body.query), ['tulpen', 'rozen', 'anjers']);
    assert.ok(requests.every((r) => r.headers['X-Search-Recency'] === 'week'));
    assert.strictEqual(/** @type {RegExpMatchArray} */ (out.match(/^# Search Results for:/gm)).length, 1);
    assert.match(out, /^# Search Results for: "tulpen", "rozen", "anjers"\n\*\*Mode:\*\* web \| \*\*Results:\*\* 3\n/);
    assert.match(out, /## Search 2: "rozen"\n\n### \[2\. Over rozen\]\(https:\/\/rozen\.example\/\)/);
    assert.match(out, /## Sources\n\[1\] \[Over tulpen\]\(https:\/\/tulpen\.example\/\)\n\[2\] \[Over rozen\]\(https:\/\/rozen\.example\/\)\n\[3\] \[Over anjers\]/);
    assert.strictEqual(/** @type {RegExpMatchArray} */ (out.match(/^## Sources$/gm)).length, 1);
    assert.match(out, /People also ask:\*\* Vraag over tulpen\? · Vraag over rozen\? · Vraag over anjers\?/);
    assert.strictEqual(/** @type {RegExpMatchArray} */ (out.match(/Only cite URLs listed above/g)).length, 1);
    assert.deepStrictEqual(cards.map((c) => c.query), ['tulpen', 'rozen', 'anjers'], 'one card per query');
    // The sources of the whole call are what the chat's steps line lists.
    const { stepFacts } = require('../core/tools/stepFacts.mts');
    assert.strictEqual(stepFacts('agent_search', {}, out).sources.length, 3);
});

test('the service path: a query that fails or finds nothing does not cost the others their answer; all failing is a failed search', async () => {
    serviceFetch({ fail: 'kapot', empty: 'niks' });
    const out = String(await executeAgentSearchTool('agent_search', { query: 'tulpen', queries: ['kapot', 'niks'] }));
    assert.match(out, /### \[1\. Over tulpen\]/);
    assert.match(out, /## Search 2: "kapot"\n\nThis search failed: Agent Search API error \(502\)/);
    assert.match(out, /## Search 3: "niks"\n\nNo results for this query\./);
    const failed = await executeAgentSearchTool('agent_search', { query: 'kapot', queries: ['niks'] });
    assert.ok(isToolErrorResult(failed));
    assert.match(/** @type {any} */ (failed).error, /^Search failed: Agent Search API error \(502\)/);
});

test('the service path hands the web results card to onResults, after its pictures were kept; none for no hits or a failure', async () => {
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    /** @type {any[]} */
    let results = [
        { title: 'A', url: 'https://a.example/', markdown: '# A page\n\nAbout tulips.', image: 'https://img.a.example/a.png', metadata: { site: 'A Site', published: '2026-11-30' } },
        { title: 'B', url: 'https://b.example/', markdown: 'b' },
    ];
    globalThis.fetch = /** @type {any} */ (async () => ({ ok: true, status: 200, text: async () => '', json: async () => ({ mode_used: 'web', results }) }));
    const { fetchImpl } = pictureFetch(PNG);
    /** @type {any[]} */
    const cards = [];
    const ctx = { imageOwner: { userId: 'u7' }, imageDeps: { fetchImpl, storage: memoryStorage(), measure: async () => null }, onResults: (/** @type {any} */ c) => cards.push(c) };
    await executeAgentSearchTool('agent_search', { query: 'tulp' }, ctx);
    assert.strictEqual(cards.length, 1);
    assert.deepStrictEqual(cards[0].sources.map((/** @type {any} */ s) => [s.title, s.site, s.snippet, s.date]), [['A', 'A Site', 'A page About tulips.', '2026-11-30'], ['B', undefined, 'b', undefined]]);
    assert.match(cards[0].sources[0].image.url, /^\/api\/storage\/file\/users\/u7\/images\/web-/);
    results = [];
    await executeAgentSearchTool('agent_search', { query: 'tulp' }, ctx);
    globalThis.fetch = /** @type {any} */ (async () => { throw new Error('down'); });
    await executeAgentSearchTool('agent_search', { query: 'tulp' }, ctx);
    assert.strictEqual(cards.length, 1);
});

test('the service path: a hit without a picture gets its page head\'s og:image in the card\'s update, never in the text', async () => {
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 8, 9]);
    const results = [
        { title: 'A', url: 'https://a.example/', markdown: 'a', image: 'https://img.a.example/a.png' },
        { title: 'B', url: 'https://b.example', markdown: 'b' },
    ];
    globalThis.fetch = /** @type {any} */ (async () => ({ ok: true, status: 200, text: async () => '', json: async () => ({ mode_used: 'web', results }) }));
    const { fetchImpl } = pictureFetch(PNG);
    /** @type {string[]} */
    const heads = [];
    const headFetch = async (/** @type {string} */ url) => {
        heads.push(url);
        let sent = false;
        const bytes = Buffer.from('<head><meta property="og:image" content="https://cdn.b.example/lead.png"></head>');
        return /** @type {any} */ ({
            ok: true, status: 200, url, headers: { get: () => 'text/html' },
            body: { getReader: () => ({ read: async () => (sent ? { done: true } : (sent = true, { done: false, value: bytes })), cancel: async () => {} }), cancel: async () => {} },
        });
    };
    /** @type {any[]} */
    const later = [];
    const ctx = {
        imageOwner: { userId: 'u7' }, imageDeps: { fetchImpl, headFetch, storage: memoryStorage(), measure: async () => null },
        onResults: (/** @type {any} */ _c, /** @type {any} */ l) => later.push(l),
    };
    const out = String(await executeAgentSearchTool('agent_search', { query: 'tulp' }, ctx));
    assert.ok(!out.includes('cdn.b.example'));
    assert.strictEqual(out.split('\n').filter((l) => l.startsWith('Image: ')).length, 1);
    assert.deepStrictEqual(heads, ['https://b.example/'], 'only the hit without a picture');
    const updated = await later[0];
    assert.match(updated.sources[1].image.url, /^\/api\/storage\/file\/users\/u7\/images\/web-/);
    assert.ok(!JSON.stringify(updated).includes('cdn.b.example'));
});

test('the service path: the icons of the sources\' sites come with the card\'s update as stored copies; none without a member', async () => {
    const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 4, 4]);
    const results = [{ title: 'A', url: 'https://a.example/', markdown: 'a' }, { title: 'B', url: 'https://www.b.example/x', markdown: 'b' }];
    globalThis.fetch = /** @type {any} */ (async () => ({ ok: true, status: 200, text: async () => '', json: async () => ({ mode_used: 'web', results }) }));
    const { fetchImpl, asked } = pictureFetch(PNG);
    /** @type {any[]} */
    const later = [];
    const imageDeps = { fetchImpl, headFetch: async () => { throw new Error('none'); }, storage: memoryStorage(), measure: async () => null, memo: createIconMemo() };
    const onResults = (/** @type {any} */ _c, /** @type {any} */ l) => later.push(l);
    const out = String(await executeAgentSearchTool('agent_search', { query: 'tulp' }, { imageOwner: { userId: 'u7' }, imageDeps, onResults }));
    assert.ok(!/favicon|web-icon/.test(out), 'the model reads nothing about icons');
    const updated = await later[0];
    for (const s of updated.sources) assert.match(s.icon, /^\/api\/storage\/file\/users\/u7\/images\/web-icon-[0-9a-f]{40}\.png$/);
    assert.deepStrictEqual(asked.sort(), ['https://a.example/favicon.ico', 'https://www.b.example/favicon.ico']);
    await executeAgentSearchTool('agent_search', { query: 'tulp' }, { imageOwner: null, imageDeps, onResults });
    assert.strictEqual(later[1], undefined);
    assert.strictEqual(asked.length, 2);
});
