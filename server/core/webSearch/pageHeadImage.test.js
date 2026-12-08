'use strict';

/**
 * The picture a page names for itself, read from its head only
 * (core/webSearch/pageHeadImage.mts). The fetch is injected: no network.
 *
 * Run: cd server && node --test core/webSearch/pageHeadImage.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readPageImage, pageHeadBytes } = require('./pageHeadImage.mts');

/** A page answered in chunks; `reads` counts the chunks the reader took. */
function pageFetch(chunks, { contentType = 'text/html; charset=utf-8', ok = true, url = '' } = {}) {
    const state = { reads: 0, cancelled: false, init: null };
    const fetchImpl = async (asked, init) => {
        state.init = init;
        return {
            ok, status: ok ? 200 : 404, url: url || asked,
            headers: { get: (h) => (h.toLowerCase() === 'content-type' ? contentType : null) },
            body: {
                cancel: async () => { state.cancelled = true; },
                getReader: () => ({
                    read: async () => {
                        if (state.reads >= chunks.length) return { done: true };
                        state.reads += 1;
                        return { done: false, value: Buffer.from(chunks[state.reads - 1]) };
                    },
                    cancel: async () => { state.cancelled = true; },
                }),
            },
        };
    };
    return { fetchImpl, state };
}

test('the og:image of the head, resolved against the page, and the body after </head> is never read', async () => {
    const { fetchImpl, state } = pageFetch([
        '<html><head><title>Nieuws</title><meta property="og:image" content="/img/lead.jpg">',
        '</head><body>',
        '<p>Lange tekst</p>'.repeat(100),
    ]);
    const image = await readPageImage('https://news.example/artikel', { fetchImpl });
    assert.equal(image, 'https://news.example/img/lead.jpg');
    assert.equal(state.reads, 2, 'stopped at </head>');
    assert.equal(state.cancelled, true);
    assert.equal(state.init.method, 'GET');
    assert.ok(!('Cookie' in state.init.headers) && !('Referer' in state.init.headers));
});

test('twitter:image when there is no og:image; </head> split over two chunks still stops the read', async () => {
    const { fetchImpl, state } = pageFetch([
        '<head><meta name="twitter:image" content="https://cdn.example/t.png"></he',
        'ad><body>',
        'rest',
    ]);
    assert.equal(await readPageImage('https://a.example/', { fetchImpl }), 'https://cdn.example/t.png');
    assert.equal(state.reads, 2);
});

test('at most maxBytes are read', async () => {
    const { fetchImpl, state } = pageFetch(['<head>', 'x'.repeat(1000), 'y'.repeat(1000), '<meta property="og:image" content="https://a.example/late.png"></head>']);
    assert.equal(await readPageImage('https://a.example/', { fetchImpl, maxBytes: 1500 }), '');
    assert.equal(state.reads, 3);
});

test('no picture for a page that is not HTML, fails, names none, names an http one, or throws', async () => {
    assert.equal(await readPageImage('https://a.example/r.pdf', { fetchImpl: pageFetch(['%PDF-'], { contentType: 'application/pdf' }).fetchImpl }), '');
    assert.equal(await readPageImage('https://a.example/', { fetchImpl: pageFetch(['<head><meta property="og:image" content="https://a.example/x.png">'], { ok: false }).fetchImpl }), '');
    assert.equal(await readPageImage('https://a.example/', { fetchImpl: pageFetch(['<head><title>t</title></head>']).fetchImpl }), '');
    assert.equal(await readPageImage('https://a.example/', { fetchImpl: pageFetch(['<head><meta property="og:image" content="http://a.example/x.png"></head>']).fetchImpl }), '');
    assert.equal(await readPageImage('https://a.example/', { fetchImpl: async () => { throw Object.assign(new Error('https://a.example/ timed out'), { name: 'TimeoutError' }); } }), '');
});

test('WEB_SEARCH_PAGE_HEAD_BYTES: 64 KB by default, 0 = up to the page cap', () => {
    const before = process.env.WEB_SEARCH_PAGE_HEAD_BYTES;
    try {
        delete process.env.WEB_SEARCH_PAGE_HEAD_BYTES;
        assert.equal(pageHeadBytes(), 64 * 1024);
        process.env.WEB_SEARCH_PAGE_HEAD_BYTES = '0';
        assert.equal(pageHeadBytes(), 512 * 1024);
        process.env.WEB_SEARCH_PAGE_HEAD_BYTES = '20000';
        assert.equal(pageHeadBytes(), 20000);
    } finally {
        if (before === undefined) delete process.env.WEB_SEARCH_PAGE_HEAD_BYTES;
        else process.env.WEB_SEARCH_PAGE_HEAD_BYTES = before;
    }
});
