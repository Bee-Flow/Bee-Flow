'use strict';

/**
 * agent_search mode "images" (integrations/imageSearch.mts): Serper's image
 * results downloaded and kept for the member, the model reading a numbered
 * list of own addresses. Serper, the downloads and the storage are fakes.
 *
 * Run: cd server && node --test integrations/imageSearch.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { executeImageSearch } = require('./imageSearch.mts');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

function images(bodyFor) {
    const asked = [];
    const fetchImpl = async (url) => {
        asked.push(url);
        const bytes = bodyFor(url);
        if (!bytes) return { ok: false, status: 403, headers: { get: () => null }, body: { cancel: async () => {} } };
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
    return { asked, deps: { fetchImpl, storage, measure: async () => ({ width: 1200, height: 800 }) } };
}

const found = (n, over = {}) => ({
    title: `Tulp ${n}`, imageUrl: `https://img${n}.test/t.png`, thumbnailUrl: `https://thumb.test/${n}`, width: 1200, height: 800,
    source: `Site ${n}`, domain: `site${n}.test`, link: `https://site${n}.test/tulp`, ...over,
});

test('a numbered list of the member\'s copies: title, own address, size, the page it was found on', async () => {
    const { asked, deps } = images((url) => (url.includes('img2') ? SVG : url.includes('img3') ? null : PNG));
    const calls = [];
    const out = await executeImageSearch({ query: 'tulpen', max_results: 4 }, { imageOwner: { userId: 'u1' } }, {
        apiKey: async () => 'k',
        serperImages: async (q, o) => { calls.push({ q, o }); return [found(1), found(2), found(3), found(4)]; },
        images: deps,
    });
    assert.deepEqual(calls, [{ q: { query: 'tulpen', num: 4 }, o: { apiKey: 'k' } }]);
    assert.equal(typeof out, 'string');
    const text = String(out);
    assert.match(text, /^# Image results for: "tulpen"\n\*\*Mode:\*\* images \| \*\*Images:\*\* 4/);
    assert.match(text, /1\. \*\*Tulp 1\*\*\n {3}Image: \/api\/storage\/file\/users\/u1\/images\/web-[0-9a-f]{40}\.png\n {3}Size: 1200×800, 1 KB\n {3}Found on: \[site1\.test\]\(https:\/\/site1\.test\/tulp\)/);
    assert.ok(asked.includes('https://thumb.test/2'), 'an SVG original falls back to the thumbnail');
    assert.ok(asked.includes('https://thumb.test/3'), 'a refused original falls back to the thumbnail');
    assert.ok(!/https:\/\/img\d\.test|thumb\.test/.test(text), 'no third-party picture address in the answer');
    assert.match(text, /Bee Flow copies of the pictures/);
});

test('at most WEB_SEARCH_IMAGE_SEARCH_MAX pictures (default 10)', async () => {
    const { deps } = images(() => PNG);
    let asked = 0;
    await executeImageSearch({ query: 'x', max_results: 50 }, { imageOwner: { userId: 'u1' } }, {
        apiKey: async () => 'k', serperImages: async ({ num }) => { asked = num; return []; }, images: deps,
    });
    assert.equal(asked, 10);
});

test('no member, incognito, no key, nothing downloadable or a Serper failure: an error and no address', async () => {
    const { asked, deps } = images(() => PNG);
    const serperImages = async () => [found(1)];
    for (const imageOwner of [null, { userId: null }, { userId: 'u1', incognito: true }, { userId: 'guest_x' }]) {
        const r = await executeImageSearch({ query: 'x' }, { imageOwner }, { apiKey: async () => 'k', serperImages, images: deps });
        assert.match(r.error, /not available in this conversation/);
    }
    assert.equal(asked.length, 0);
    assert.match((await executeImageSearch({ query: 'x' }, { imageOwner: { userId: 'u1' } }, { apiKey: async () => '', serperImages, images: deps })).error, /Serper/);
    const svgOnly = images(() => SVG);
    const none = await executeImageSearch({ query: 'x' }, { imageOwner: { userId: 'u1' } }, { apiKey: async () => 'k', serperImages, images: svgOnly.deps });
    assert.equal(none.noResults, true);
    assert.ok(!JSON.stringify(none).includes('img1.test'));
    const failed = await executeImageSearch({ query: 'x' }, { imageOwner: { userId: 'u1' } }, {
        apiKey: async () => 'k', serperImages: async () => { throw new Error('Serper HTTP 403'); }, images: deps,
    });
    assert.equal(failed.error, 'Search failed: Serper HTTP 403');
    assert.deepEqual(await executeImageSearch({ query: '  ' }, { imageOwner: { userId: 'u1' } }, {}), { error: 'query is required' });
});

test('onResults gets a photos card: the member\'s copies with the page and site they came from, no sources', async () => {
    const { deps } = images(() => PNG);
    const cards = [];
    await executeImageSearch({ query: 'tulpen', max_results: 2 }, { imageOwner: { userId: 'u1' }, onResults: (c) => cards.push(c) }, {
        apiKey: async () => 'k', serperImages: async () => [found(1), found(2)], images: deps,
    });
    assert.equal(cards.length, 1);
    assert.equal(cards[0].mode, 'images');
    assert.deepEqual(cards[0].sources, []);
    assert.equal(cards[0].photos.length, 2);
    assert.match(cards[0].photos[0].url, /^\/api\/storage\/file\/users\/u1\/images\/web-[0-9a-f]{40}\.png$/);
    assert.equal(cards[0].photos[0].pageUrl, 'https://site1.test/tulp');
    assert.equal(cards[0].photos[0].host, 'site1.test');
    assert.ok(!JSON.stringify(cards).includes('img1.test'));
});

test('no card when no picture was kept or the member may not keep pictures', async () => {
    const cards = [];
    const onResults = (c) => cards.push(c);
    const svgOnly = images(() => SVG);
    await executeImageSearch({ query: 'x' }, { imageOwner: { userId: 'u1' }, onResults }, { apiKey: async () => 'k', serperImages: async () => [found(1)], images: svgOnly.deps });
    await executeImageSearch({ query: 'x' }, { imageOwner: { userId: 'u1', incognito: true }, onResults }, { apiKey: async () => 'k', serperImages: async () => [found(1)], images: images(() => PNG).deps });
    assert.equal(cards.length, 0);
});
