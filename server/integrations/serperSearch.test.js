'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { serperSearch, normalizeResultUrl, _internals } = require('./serperSearch');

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

test('hits: the same page once, at most three per site, top stories after the organic hits', () => {
    const organic = [
        { title: 'A', link: 'https://www.site.nl/a?utm_medium=x', snippet: 'a', date: '2 days ago' },
        { title: 'A again', link: 'https://site.nl/a/' },
        { title: 'B', link: 'https://site.nl/b' },
        { title: 'C', link: 'https://site.nl/c' },
        { title: 'D', link: 'https://site.nl/d' },
        { title: 'E', link: 'https://other.org/e', snippet: 'e' },
    ];
    const hits = _internals.hitsOf({ organic, topStories: [{ title: 'News', link: 'https://news.test/n', source: 'NOS', date: '1 hour ago' }] }, 10);
    assert.deepStrictEqual(hits.map((h) => h.title), ['A', 'B', 'C', 'E', 'News']);
    assert.strictEqual(hits[0].url, 'https://www.site.nl/a');
    assert.strictEqual(hits[0].date, '2 days ago');
    assert.strictEqual(hits[0].host, 'site.nl');
    assert.deepStrictEqual(hits.map((h) => h.position), [1, 2, 3, 4, 5]);
    assert.strictEqual(hits[4].snippet, 'NOS (news)');
    assert.strictEqual(_internals.hitsOf({ organic }, 2).length, 2);
});

test('the answer box and the knowledge panel', () => {
    assert.deepStrictEqual(_internals.answerBoxOf({ title: 'Weer', answer: '12°C', link: 'https://weer.nl/' }), { title: 'Weer', text: '12°C', url: 'https://weer.nl/' });
    assert.strictEqual(_internals.answerBoxOf({ snippetHighlighted: ['1 mei', '2026'] }).text, '1 mei 2026');
    assert.strictEqual(_internals.answerBoxOf({}), null);
    const kg = _internals.knowledgeOf({ title: 'Rijksmuseum', type: 'Museum', description: 'Nationaal museum.', attributes: { Opgericht: '1800', Leeg: '' }, website: 'https://www.rijksmuseum.nl/' });
    assert.strictEqual(kg.text, 'Museum\nNationaal museum.\nOpgericht: 1800');
    assert.strictEqual(kg.url, 'https://www.rijksmuseum.nl/');
    assert.strictEqual(_internals.knowledgeOf({ title: 'Leeg' }), null);
});

test('serperSearch: asks a few extra hits for the dedupe, maps recency, returns the featured answers', async () => {
    const calls = [];
    const out = await serperSearch({ query: 'weer amsterdam', num: 5, recency: 'week' }, {
        apiKey: 'k',
        fetchImpl: fakeFetch({ organic: [{ title: 'Weer', link: 'https://weer.nl/' }], answerBox: { answer: '12°C' }, peopleAlsoAsk: [{ question: 'Gaat het regenen?' }] }, calls),
    });
    assert.strictEqual(calls[0].url, 'https://google.serper.dev/search');
    assert.deepStrictEqual(calls[0].body, { q: 'weer amsterdam', num: 9, tbs: 'qdr:w' });
    assert.strictEqual(calls[0].init.headers['X-API-KEY'], 'k');
    assert.strictEqual(out.hits.length, 1);
    assert.strictEqual(out.answer.text, '12°C');
    assert.deepStrictEqual(out.questions, ['Gaat het regenen?']);

    await serperSearch({ query: 'x', num: 3, recency: 'decade' }, { apiKey: 'k', fetchImpl: fakeFetch({}, calls) });
    assert.strictEqual(calls[1].body.tbs, undefined, 'an unknown period is ignored');
});

test('serperSearch: no key, or an error answer, throws', async () => {
    await assert.rejects(serperSearch({ query: 'x', num: 3 }, { apiKey: '' }), /not configured/);
    const failing = async () => ({ ok: false, status: 403, text: async () => 'quota exceeded' });
    await assert.rejects(serperSearch({ query: 'x', num: 3 }, { apiKey: 'k', fetchImpl: failing }), /Serper 403: quota exceeded/);
});
