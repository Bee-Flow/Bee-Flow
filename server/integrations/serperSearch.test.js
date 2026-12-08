'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { serperSearch, serperImages, normalizeResultUrl, _internals } = require('./serperSearch');

/** A fetch that answers `data` and records what was asked. */
function fakeFetch(data, calls = []) {
    return async (url, init) => {
        calls.push({ url, init, body: JSON.parse(init.body) });
        return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
    };
}

test('normalizeResultUrl: tracking parameters and the fragment go', () => {
    assert.strictEqual(normalizeResultUrl('https://example.com/a/?utm_source=x&id=3#top'), 'https://example.com/a/?id=3');
    assert.strictEqual(normalizeResultUrl('https://example.com/'), 'https://example.com/');
    assert.strictEqual(normalizeResultUrl('javascript:alert(1)'), '');
    assert.strictEqual(normalizeResultUrl(null), '');
});

test('hits: the same page once, at most two per site (WEB_SEARCH_MAX_PER_HOST), top stories after the organic hits', () => {
    const organic = [
        { title: 'A', link: 'https://www.site.nl/a?utm_medium=x', snippet: 'a', date: '2 days ago' },
        { title: 'A again', link: 'https://site.nl/a/' },
        { title: 'B', link: 'https://site.nl/b' },
        { title: 'C', link: 'https://site.nl/c' },
        { title: 'D', link: 'https://site.nl/d' },
        { title: 'E', link: 'https://other.org/e', snippet: 'e' },
    ];
    const hits = _internals.hitsOf({ organic, topStories: [{ title: 'News', link: 'https://news.test/n', source: 'NOS', date: '1 hour ago' }] }, 10);
    assert.deepStrictEqual(hits.map((h) => h.title), ['A', 'B', 'E', 'News']);
    assert.strictEqual(hits[0].url, 'https://www.site.nl/a');
    assert.strictEqual(hits[0].date, '2 days ago');
    assert.strictEqual(hits[0].host, 'site.nl');
    assert.deepStrictEqual(hits.map((h) => h.position), [1, 2, 3, 4]);
    assert.strictEqual(hits[3].snippet, 'NOS (news)');
    assert.strictEqual(_internals.hitsOf({ organic }, 2).length, 2);
    process.env.WEB_SEARCH_MAX_PER_HOST = '3';
    try {
        assert.deepStrictEqual(_internals.hitsOf({ organic }, 10).map((h) => h.title), ['A', 'B', 'C', 'E']);
    } finally {
        delete process.env.WEB_SEARCH_MAX_PER_HOST;
    }
});

test('hits: three hits of one site become two; a search inside one site keeps them all', () => {
    const organic = ['a', 'b', 'c'].map((p) => ({ title: p, link: `https://reviews.example/place/${p}` }));
    assert.deepStrictEqual(_internals.hitsOf({ organic }, 10).map((h) => h.title), ['a', 'b']);
    assert.deepStrictEqual(_internals.hitsOf({ organic }, 10, { oneSite: true }).map((h) => h.title), ['a', 'b', 'c']);
});

test('hits: a social post found first ends below a news site, nothing is dropped, positions follow the new order', () => {
    const organic = [
        { title: 'Post', link: 'https://www.instagram.com/p/abc/' },
        { title: 'Short', link: 'https://www.youtube.com/shorts/xyz' },
        { title: 'News', link: 'https://news.example/story' },
        { title: 'City', link: 'https://city.example/info' },
    ];
    const hits = _internals.hitsOf({ organic }, 10);
    assert.deepStrictEqual(hits.map((h) => h.title), ['News', 'City', 'Post', 'Short']);
    assert.deepStrictEqual(hits.map((h) => h.position), [1, 2, 3, 4]);
});

test('hits: a demoted hit does not take the place of a good one when fewer hits are asked', () => {
    const organic = [
        { title: 'Post', link: 'https://www.facebook.com/page' },
        { title: 'News', link: 'https://news.example/story' },
        { title: 'City', link: 'https://city.example/info' },
    ];
    assert.deepStrictEqual(_internals.hitsOf({ organic }, 2).map((h) => h.title), ['News', 'City']);
});

test('the answer box and the knowledge panel', () => {
    assert.deepStrictEqual(_internals.answerBoxOf({ title: 'Weer', answer: '12°C', link: 'https://weer.nl/' }), { title: 'Weer', text: '12°C', url: 'https://weer.nl/', direct: true });
    assert.strictEqual(_internals.answerBoxOf({ snippetHighlighted: ['1 mei', '2026'] }).text, '1 mei 2026');
    // A passage quoted from a page is no direct answer: its search still reads the pages.
    assert.strictEqual(_internals.answerBoxOf({ snippet: 'Uit een artikel.', link: 'https://a.nl/' }).direct, undefined);
    assert.strictEqual(_internals.answerBoxOf({}), null);
    const kg = _internals.knowledgeOf({ title: 'Rijksmuseum', type: 'Museum', description: 'Nationaal museum.', attributes: { Opgericht: '1800', Leeg: '' }, website: 'https://www.rijksmuseum.nl/' });
    assert.strictEqual(kg.text, 'Museum\nNationaal museum.\nOpgericht: 1800');
    assert.strictEqual(kg.url, 'https://www.rijksmuseum.nl/');
    assert.strictEqual(_internals.knowledgeOf({ title: 'Leeg' }), null);
});

test('serperSearch: one page of ten (margin for the dedupe), maps recency, returns the featured answers', async () => {
    const calls = [];
    const out = await serperSearch({ query: 'weer amsterdam', num: 5, recency: 'week' }, {
        apiKey: 'k',
        fetchImpl: fakeFetch({ organic: [{ title: 'Weer', link: 'https://weer.nl/' }], answerBox: { answer: '12°C' }, peopleAlsoAsk: [{ question: 'Gaat het regenen?' }] }, calls),
    });
    assert.strictEqual(calls[0].url, 'https://google.serper.dev/search');
    assert.deepStrictEqual(calls[0].body, { q: 'weer amsterdam', num: 10, tbs: 'qdr:w' });
    assert.strictEqual(calls.length, 1, 'five hits are one search credit');
    assert.strictEqual(calls[0].init.headers['X-API-KEY'], 'k');
    assert.strictEqual(out.hits.length, 1);
    assert.strictEqual(out.answer.text, '12°C');
    assert.deepStrictEqual(out.questions, ['Gaat het regenen?']);

    await serperSearch({ query: 'x', num: 3, recency: 'decade' }, { apiKey: 'k', fetchImpl: fakeFetch({}, calls) });
    assert.strictEqual(calls[1].body.tbs, undefined, 'an unknown period is ignored');
});

test('serperSearch: more than ten hits fetch page two; the answers come from page one; a failing page two costs only its hits', async () => {
    const page = (from, n) => Array.from({ length: n }, (_, i) => ({ title: `T${from + i}`, link: `https://s${from + i}.test/` }));
    const calls = [];
    const paged = async (url, init) => {
        const body = JSON.parse(init.body);
        calls.push(body);
        const data = body.page === 2 ? { organic: page(10, 10), answerBox: { answer: 'not this one' } } : { organic: page(0, 10), answerBox: { answer: 'page one' } };
        return { ok: true, status: 200, json: async () => data, text: async () => '' };
    };
    const out = await serperSearch({ query: 'q', num: 15, recency: 'day' }, { apiKey: 'k', fetchImpl: paged });
    assert.deepStrictEqual(calls, [{ q: 'q', num: 10, tbs: 'qdr:d' }, { q: 'q', num: 10, tbs: 'qdr:d', page: 2 }]);
    assert.strictEqual(out.hits.length, 15);
    assert.strictEqual(out.hits[14].title, 'T14');
    assert.strictEqual(out.answer.text, 'page one');

    const secondFails = async (url, init) => (JSON.parse(init.body).page === 2
        ? { ok: false, status: 500, text: async () => 'down' }
        : { ok: true, status: 200, json: async () => ({ organic: page(0, 10) }), text: async () => '' });
    const partial = await serperSearch({ query: 'q', num: 20 }, { apiKey: 'k', fetchImpl: secondFails });
    assert.strictEqual(partial.hits.length, 10);
});

test('serperSearch: no key, or an error answer, throws', async () => {
    await assert.rejects(serperSearch({ query: 'x', num: 3 }, { apiKey: '' }), /not configured/);
    const failing = async () => ({ ok: false, status: 403, text: async () => 'quota exceeded' });
    await assert.rejects(serperSearch({ query: 'x', num: 3 }, { apiKey: 'k', fetchImpl: failing }), /Serper 403: quota exceeded/);
});

test('pictures: a hit, a top story and the knowledge panel keep their https imageUrl; http and junk become empty', () => {
    const hits = _internals.hitsOf({
        organic: [
            { title: 'A', link: 'https://a.test/', imageUrl: 'https://img.a.test/a.jpg' },
            { title: 'B', link: 'https://b.test/', imageUrl: 'http://img.b.test/b.jpg' },
            { title: 'C', link: 'https://c.test/', imageUrl: 'data:image/png;base64,AAAA' },
            { title: 'D', link: 'https://d.test/' },
        ],
        topStories: [{ title: 'News', link: 'https://news.test/n', imageUrl: 'https://news.test/n.webp#x' }],
    }, 10);
    assert.deepStrictEqual(hits.map((h) => h.image), ['https://img.a.test/a.jpg', '', '', '', 'https://news.test/n.webp']);
    const kg = _internals.knowledgeOf({ title: 'Rijksmuseum', type: 'Museum', imageUrl: 'https://kg.test/rm.png' });
    assert.strictEqual(kg.image, 'https://kg.test/rm.png');
    assert.strictEqual(_internals.knowledgeOf({ title: 'X', type: 'Y', imageUrl: 'https://user:pw@kg.test/x.png' }).image, '');
});

test('serperImages: one request to the image endpoint, at most ten, https pictures only', async () => {
    const calls = [];
    const images = [
        { title: 'Tulp', imageUrl: 'https://i.test/tulp.jpg', imageWidth: 1200, imageHeight: 800, thumbnailUrl: 'https://t.test/tulp', source: 'Flora', domain: 'flora.test', link: 'https://flora.test/tulp?utm_source=x' },
        { title: 'Plain http', imageUrl: 'http://i.test/x.jpg', thumbnailUrl: 'http://t.test/x' },
        { title: 'Only thumbnail', imageUrl: 'http://i.test/y.jpg', thumbnailUrl: 'https://t.test/y', link: 'https://y.test/' },
    ];
    const out = await serperImages({ query: 'tulp', num: 25 }, { apiKey: 'k', fetchImpl: fakeFetch({ images }, calls) });
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].url, 'https://google.serper.dev/images');
    assert.deepStrictEqual(calls[0].body, { q: 'tulp', num: 10 });
    assert.deepStrictEqual(out[0], {
        title: 'Tulp', imageUrl: 'https://i.test/tulp.jpg', thumbnailUrl: 'https://t.test/tulp', width: 1200, height: 800,
        source: 'Flora', domain: 'flora.test', link: 'https://flora.test/tulp',
    });
    assert.deepStrictEqual(out.map((i) => i.title), ['Tulp', 'Only thumbnail']);
    assert.strictEqual(out[1].imageUrl, '');
    assert.strictEqual(out[1].domain, 'y.test');
    await assert.rejects(serperImages({ query: 'x', num: 3 }, { apiKey: '' }), /not configured/);
    const failing = async () => ({ ok: false, status: 403, text: async () => 'quota for tulp' });
    await assert.rejects(serperImages({ query: 'x', num: 3 }, { apiKey: 'k', fetchImpl: failing }), (e) => e.message === 'Serper HTTP 403');
});
