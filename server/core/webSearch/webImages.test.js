'use strict';

/**
 * The pictures of a web search (core/webSearch/webImages.mts): sniffed,
 * capped, downloaded through the SSRF guard, kept once per content for the
 * member, and only for a member who may keep them. Fetch and storage are
 * fakes; one case runs the real safeFetch against a private address.
 *
 * Run: cd server && node --test core/webSearch/webImages.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const {
    webImageFormat, downloadImage, storeWebImage, createImageCollector, imageLine, canKeepImages,
    webSearchImageBudgetMs, imageBudgetMs,
} = require('./webImages.mts');

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG_HEAD = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const AVIF = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypavif'), Buffer.from([0, 0, 0, 0]), Buffer.from('avifmif1miaf')]);
const AVIF_COMPAT = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmif1'), Buffer.from([0, 0, 0, 0]), Buffer.from('avifmiaf')]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.from([0, 0, 0, 0]), Buffer.from('mif1heic')]);

/** A fetch answering `bytes` (in `chunks` pieces), recording what was asked. */
function respond(bytes, { status = 200, length = null, chunks = 1 } = {}) {
    const asked = [];
    const fetchImpl = async (url, init) => {
        asked.push({ url, init });
        const size = Math.ceil(bytes.length / chunks);
        let at = 0;
        return {
            ok: status < 400, status,
            headers: { get: (h) => (h.toLowerCase() === 'content-length' && length !== null ? String(length) : null) },
            body: {
                cancel: async () => {},
                getReader: () => ({
                    read: async () => {
                        if (at >= bytes.length) return { done: true };
                        const value = bytes.subarray(at, at + size);
                        at += size;
                        return { done: false, value };
                    },
                    cancel: async () => {},
                }),
            },
        };
    };
    return { fetchImpl, asked };
}

/** An in-memory storageStore with the same key and address shapes. */
function fakeStorage({ available = true } = {}) {
    const files = new Map();
    const uploads = [];
    return {
        files, uploads,
        isAvailable: () => available,
        buildKey: (userId, category, filename) => `users/${userId}/${category}/${filename}`,
        headFile: async (key) => {
            if (!files.has(key)) throw Object.assign(new Error('Object not found'), { name: 'NoSuchKey' });
            return { contentLength: files.get(key).bytes.length };
        },
        uploadFile: async (key, bytes, contentType) => { uploads.push(key); files.set(key, { bytes, contentType }); },
        buildProxyUrl: (key) => `/api/storage/file/${key}`,
    };
}

const measure = async () => ({ width: 640, height: 480 });

test('webImageFormat: png, jpeg, gif, webp and avif by signature; SVG, HTML and HEIC are not pictures here', () => {
    assert.equal(webImageFormat(PNG_HEAD), 'png');
    assert.equal(webImageFormat(JPEG_HEAD), 'jpeg');
    assert.equal(webImageFormat(Buffer.from('GIF89a......')), 'gif');
    assert.equal(webImageFormat(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])), 'webp');
    assert.equal(webImageFormat(AVIF), 'avif');
    assert.equal(webImageFormat(AVIF_COMPAT), 'avif', 'avif as a compatible brand');
    assert.equal(webImageFormat(HEIC), null);
    assert.equal(webImageFormat(SVG), null);
    assert.equal(webImageFormat(Buffer.from('<!doctype html><html></html>')), null);
    assert.equal(webImageFormat(Buffer.alloc(0)), null);
});

test('downloadImage: a picture, with a neutral user agent and no cookie or referrer', async () => {
    const { fetchImpl, asked } = respond(PNG_HEAD, { chunks: 3 });
    const got = await downloadImage('https://img.test/a.png', { fetchImpl });
    assert.equal(got.ok, true);
    assert.equal(got.ok && got.mimeType, 'image/png');
    assert.deepEqual(got.ok && [...got.bytes], [...PNG_HEAD]);
    const headers = asked[0].init.headers;
    assert.equal(headers['User-Agent'], 'Mozilla/5.0 (compatible; ImageFetch/1.0)');
    assert.deepEqual(Object.keys(headers).sort(), ['Accept', 'User-Agent']);
});

test('downloadImage: refuses SVG and other non-pictures, an error answer, and anything over the cap', async () => {
    assert.deepEqual(await downloadImage('https://img.test/a.svg', { fetchImpl: respond(SVG).fetchImpl }), { ok: false, reason: 'not_image' });
    assert.deepEqual(await downloadImage('https://img.test/a', { fetchImpl: respond(PNG_HEAD, { status: 404 }).fetchImpl }), { ok: false, reason: 'http' });
    const big = Buffer.concat([PNG_HEAD, Buffer.alloc(5000)]);
    assert.deepEqual(await downloadImage('https://img.test/big', { fetchImpl: respond(big, { length: big.length }).fetchImpl, maxBytes: 2048 }), { ok: false, reason: 'too_large' }, 'declared too large');
    assert.deepEqual(await downloadImage('https://img.test/big', { fetchImpl: respond(big, { chunks: 4 }).fetchImpl, maxBytes: 2048 }), { ok: false, reason: 'too_large' }, 'streamed past the cap');
});

test('downloadImage: a private or internal address is refused by the real SSRF guard', async () => {
    assert.deepEqual(await downloadImage('https://127.0.0.1/a.png'), { ok: false, reason: 'private' });
    assert.deepEqual(await downloadImage('https://localhost/a.png'), { ok: false, reason: 'private' });
});

test('storeWebImage: named by content, so the same picture twice is one file of its owner', async () => {
    const storage = fakeStorage();
    const a = await storeWebImage(PNG_HEAD, 'png', 'u1', storage);
    const b = await storeWebImage(Buffer.from(PNG_HEAD), 'png', 'u1', storage);
    assert.equal(a, b);
    assert.match(a, /^\/api\/storage\/file\/users\/u1\/images\/web-[0-9a-f]{40}\.png$/);
    assert.equal(storage.uploads.length, 1);
    const other = await storeWebImage(PNG_HEAD, 'png', 'u2', storage);
    assert.match(other, /^\/api\/storage\/file\/users\/u2\//, 'another member keeps their own copy');
    assert.equal(await storeWebImage(JPEG_HEAD, 'jpeg', 'u1', storage).then((u) => u.endsWith('.jpg')), true);
});

test('no member, a guest of a public agent, an incognito turn or no object storage: nothing is fetched or kept', async () => {
    // A guest's pictures would sit under users/guest_…/ where nobody can open or delete them.
    for (const owner of [null, { userId: null }, { userId: '' }, { userId: 'u1', incognito: true }, { userId: 'guest_ab12cd34' }]) {
        const { fetchImpl, asked } = respond(PNG_HEAD);
        const c = createImageCollector({ owner, max: 6, deadline: Date.now() + 5000, deps: { fetchImpl, storage: fakeStorage(), measure } });
        c.add('a', ['https://img.test/a.png']);
        assert.equal((await c.settle()).size, 0);
        assert.equal(asked.length, 0);
    }
    assert.equal(canKeepImages({ userId: 'u1' }), true);
    assert.equal(canKeepImages({ userId: 'guest_ab12cd34' }), false);
    const { fetchImpl, asked } = respond(PNG_HEAD);
    const c = createImageCollector({ owner: { userId: 'u1' }, max: 6, deadline: Date.now() + 5000, deps: { fetchImpl, storage: fakeStorage({ available: false }), measure } });
    c.add('a', ['https://img.test/a.png']);
    assert.equal((await c.settle()).size, 0);
    assert.equal(asked.length, 0);
});

test('the collector: kept per key with its own address, size and host; the cap, http and duplicate addresses respected', async () => {
    const { fetchImpl, asked } = respond(PNG_HEAD);
    const storage = fakeStorage();
    const c = createImageCollector({ owner: { userId: 'u1' }, max: 2, deadline: Date.now() + 5000, deps: { fetchImpl, storage, measure } });
    c.add('hit1', ['https://www.img.test/a.png']);
    c.add('hit2', ['https://www.img.test/a.png']);
    c.add('hit3', ['http://img.test/plain.png']);
    c.add('hit4', ['https://img.test/b.png']);
    c.add('hit5', ['https://img.test/c.png']);
    const kept = await c.settle();
    assert.deepEqual([...kept.keys()], ['hit1', 'hit4']);
    assert.deepEqual(asked.map((a) => a.url), ['https://www.img.test/a.png', 'https://img.test/b.png']);
    const one = kept.get('hit1');
    assert.equal(one.host, 'img.test');
    assert.equal(one.width, 640);
    assert.equal(one.mimeType, 'image/png');
    assert.match(one.url, /^\/api\/storage\/file\/users\/u1\/images\/web-/);
    assert.equal(storage.uploads.length, 1, 'the same bytes twice are one file');
    assert.equal(imageLine({ ...one, bytes: 2048 }), `Image: ${one.url} (640×480, 2 KB, from img.test)`);
});

test('the collector: a failed original falls back to the next candidate', async () => {
    const fetchImpl = async (url, init) => (url.includes('orig')
        ? respond(SVG).fetchImpl(url, init)
        : respond(JPEG_HEAD).fetchImpl(url, init));
    const c = createImageCollector({ owner: { userId: 'u1' }, max: 6, deadline: Date.now() + 5000, deps: { fetchImpl, storage: fakeStorage(), measure } });
    c.add('x', ['https://img.test/orig.svg', 'https://thumbs.test/x']);
    const kept = await c.settle();
    assert.equal(kept.get('x').mimeType, 'image/jpeg');
    assert.equal(kept.get('x').host, 'thumbs.test');
});

test('the collector: a slow picture is left out at the deadline; the fast one is kept', async () => {
    const fast = respond(PNG_HEAD).fetchImpl;
    const fetchImpl = (url, init) => (url.includes('slow')
        ? new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' }))))
        : fast(url, init));
    const started = Date.now();
    const c = createImageCollector({ owner: { userId: 'u1' }, max: 6, deadline: Date.now() + 150, deps: { fetchImpl, storage: fakeStorage(), measure } });
    c.add('slow', ['https://slow.test/a.png']);
    c.add('fast', ['https://fast.test/a.png']);
    const kept = await c.settle();
    assert.deepEqual([...kept.keys()], ['fast']);
    assert.ok(Date.now() - started < 2000, 'settles by the deadline');
});

test('the collector: settle(by) stops waiting before the deadline, for a search whose text is ready', async () => {
    const fetchImpl = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' }))));
    const started = Date.now();
    const c = createImageCollector({ owner: { userId: 'u1' }, max: 6, deadline: Date.now() + 60_000, deps: { fetchImpl, storage: fakeStorage(), measure } });
    c.add('slow', ['https://slow.test/a.png']);
    const kept = await c.settle(Date.now() + 50);
    assert.equal(kept.size, 0);
    assert.ok(Date.now() - started < 1000, 'does not wait for the deadline');
});

test('the collector: the focal point travels in the address the model reads, so a card crops around the subject', async () => {
    const focusAt = async () => ({ width: 640, height: 480, focus: { x: 81.4, y: 19.6 } });
    const c = createImageCollector({ owner: { userId: 'u1' }, max: 2, deadline: Date.now() + 5000, deps: { fetchImpl: respond(PNG_HEAD).fetchImpl, storage: fakeStorage(), measure: focusAt } });
    c.add('hit', ['https://img.test/a.png']);
    const one = (await c.settle()).get('hit');
    assert.match(one.url, /^\/api\/storage\/file\/users\/u1\/images\/web-[0-9a-f]+\.png#focus=81,20$/);
    assert.deepEqual(one.focus, { x: 81.4, y: 19.6 });
    assert.ok(imageLine(one).startsWith(`Image: ${one.url} (`));
});

test('the real measure finds the subject of a picture whose subject is off-centre', async () => {
    const subject = await sharp({ create: { width: 60, height: 60, channels: 3, background: { r: 255, g: 40, b: 0 } } }).png().toBuffer();
    const jpeg = await sharp({ create: { width: 600, height: 300, channels: 3, background: { r: 120, g: 120, b: 120 } } })
        .composite([{ input: subject, left: 500, top: 20 }]).jpeg().toBuffer();
    const c = createImageCollector({ owner: { userId: 'u1' }, max: 1, deadline: Date.now() + 5000, deps: { fetchImpl: respond(jpeg).fetchImpl, storage: fakeStorage() } });
    c.add('a', ['https://img.test/a.jpg']);
    const kept = (await c.settle()).get('a');
    assert.ok(kept.focus && kept.focus.x > 80 && kept.focus.y < 30, JSON.stringify(kept.focus));
    assert.match(kept.url, /#focus=\d+,\d+$/);
});

test('WEB_SEARCH_IMAGE_BUDGET_MS: the pictures of a web search get their own short budget', () => {
    assert.equal(webSearchImageBudgetMs(), 2500);
    process.env.WEB_SEARCH_IMAGE_BUDGET_MS = '0';
    try {
        assert.equal(webSearchImageBudgetMs(), imageBudgetMs(), '0 = the page budget, as before');
    } finally {
        delete process.env.WEB_SEARCH_IMAGE_BUDGET_MS;
    }
});

test('the real measure reads the size from the header', async () => {
    const png = await sharp({ create: { width: 3, height: 2, channels: 3, background: '#ffffff' } }).png().toBuffer();
    const c = createImageCollector({ owner: { userId: 'u1' }, max: 1, deadline: Date.now() + 5000, deps: { fetchImpl: respond(png).fetchImpl, storage: fakeStorage() } });
    c.add('a', ['https://img.test/a.png']);
    const kept = (await c.settle()).get('a');
    assert.deepEqual([kept.width, kept.height, kept.bytes], [3, 2, png.length]);
});
