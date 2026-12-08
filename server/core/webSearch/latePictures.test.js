'use strict';

/**
 * The pictures of a web search that come after its text
 * (core/webSearch/latePictures.mts): the page head's og:image kept for the
 * member, within a count and a time budget, behind the same gates as every
 * kept picture. Fetches and storage are injected: no network.
 *
 * Run: cd server && node --test core/webSearch/latePictures.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLatePictures, latePicturesMs, latePicturesMax } = require('./latePictures.mts');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 5, 6]);

function body(bytes) {
    let sent = false;
    return { getReader: () => ({ read: async () => (sent ? { done: true } : (sent = true, { done: false, value: bytes })), cancel: async () => {} }), cancel: async () => {} };
}

function deps({ slow = () => false } = {}) {
    const pages = [];
    const pictures = [];
    const headFetch = async (url, init) => {
        pages.push(url);
        if (slow(url)) return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('late'), { name: 'TimeoutError' }))));
        const html = `<html><head><meta property="og:image" content="https://cdn.example${new URL(url).pathname}.png"></head>`;
        return { ok: true, status: 200, url, headers: { get: () => 'text/html' }, body: body(Buffer.from(html)) };
    };
    const fetchImpl = async (url) => {
        pictures.push(url);
        return { ok: true, status: 200, headers: { get: () => null }, body: body(Buffer.concat([PNG, Buffer.from(url)])) };
    };
    const storage = {
        isAvailable: () => true,
        buildKey: (u, c, f) => `users/${u}/${c}/${f}`,
        headFile: async () => { throw new Error('none'); },
        uploadFile: async () => {},
        buildProxyUrl: (k) => `/api/storage/file/${k}`,
    };
    return { pages, pictures, deps: { headFetch, fetchImpl, storage, measure: async () => ({ width: 1200, height: 630 }) } };
}

function withEnv(vars, fn) {
    const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    return Promise.resolve().then(fn).finally(() => {
        for (const [k, v] of Object.entries(before)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    });
}

test('a page head\'s og:image and a known page picture are kept for the member, keyed by the hit', async () => {
    const d = deps();
    const late = createLatePictures({ owner: { userId: 'u1' }, deps: d.deps });
    late.readHead('https://a.example/one', 'https://a.example/one');
    late.add('https://b.example/two', ['https://b.example/og.png']);
    const { images, counts } = await late.settle();
    assert.deepEqual([...images.keys()].sort(), ['https://a.example/one', 'https://b.example/two']);
    for (const image of images.values()) assert.match(image.url, /^\/api\/storage\/file\/users\/u1\/images\/web-[0-9a-f]{40}\.png$/);
    assert.deepEqual(d.pictures.sort(), ['https://b.example/og.png', 'https://cdn.example/one.png']);
    assert.equal(counts.reads, 1);
    assert.equal(counts.found, 1);
    assert.equal(counts.kept, 2);
    assert.ok(counts.ms >= 0);
});

test('no member, a guest, an incognito turn, no storage or switched off: nothing is read', async () => {
    for (const [owner, over] of [[null, {}], [{ userId: 'guest_abc' }, {}], [{ userId: 'u1', incognito: true }, {}], [{ userId: 'u1' }, { storage: { isAvailable: () => false } }]]) {
        const d = deps();
        const late = createLatePictures({ owner, deps: { ...d.deps, ...over } });
        late.readHead('https://a.example/one', 'https://a.example/one');
        late.add('https://b.example/two', ['https://b.example/og.png']);
        const { images } = await late.settle();
        assert.equal(images.size, 0);
        assert.equal(d.pages.length + d.pictures.length, 0);
    }
    const d = deps();
    const off = createLatePictures({ owner: { userId: 'u1' }, deps: d.deps, enabled: false });
    off.readHead('https://a.example/one', 'https://a.example/one');
    assert.equal((await off.settle()).images.size, 0);
    assert.equal(d.pages.length, 0);
});

test('WEB_SEARCH_LATE_PICTURES caps the pictures looked for; a slow page is let go at WEB_SEARCH_LATE_PICTURES_MS', async () => {
    await withEnv({ WEB_SEARCH_LATE_PICTURES: '2', WEB_SEARCH_LATE_PICTURES_MS: '200' }, async () => {
        const d = deps({ slow: (url) => url.includes('slow') });
        const late = createLatePictures({ owner: { userId: 'u1' }, deps: d.deps });
        late.readHead('https://slow.example/s', 'https://slow.example/s');
        late.readHead('https://a.example/one', 'https://a.example/one');
        late.readHead('https://c.example/three', 'https://c.example/three');
        const started = Date.now();
        const { images, counts } = await late.settle();
        assert.ok(Date.now() - started < 1500, 'the slow page does not hold the pictures past the budget');
        assert.deepEqual(d.pages, ['https://slow.example/s', 'https://a.example/one'], 'two looked for, the third not');
        assert.deepEqual([...images.keys()], ['https://a.example/one']);
        assert.equal(counts.reads, 2);
    });
});

test('the budgets: 6 s and 10 pictures by default; 0 = the outbound time-out and every hit', async () => {
    await withEnv({ WEB_SEARCH_LATE_PICTURES: '', WEB_SEARCH_LATE_PICTURES_MS: '' }, () => {
        assert.equal(latePicturesMs(), 6000);
        assert.equal(latePicturesMax(), 10);
    });
    await withEnv({ WEB_SEARCH_LATE_PICTURES: '0', WEB_SEARCH_LATE_PICTURES_MS: '0', OUTBOUND_HTTP_TIMEOUT_MS: '30000' }, () => {
        assert.equal(latePicturesMs(), 30000);
        assert.ok(latePicturesMax() > 1000);
    });
});
