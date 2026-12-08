'use strict';

/**
 * The web results card of one search (core/webSearch/searchCard.mts): what the
 * chat draws from a search, built from an allow-list of public web fields, with
 * only the member's own stored pictures, and capped per answer.
 *
 * Run: cd server && node --test core/webSearch/searchCard.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    cardFromPipeline, cardFromService, cardFromImages, serpDateToIso, addWebSearch, plainSnippet, maxCardEntries,
    withPictures, webResultsReceiver, webSearchesSettled,
} = require('./searchCard.mts');

const NOW = new Date('2026-12-07T10:00:00Z');
const kept = (name, over = {}) => ({ url: `/api/storage/file/users/u1/images/${name}.png`, host: 'img.example', bytes: 2048, mimeType: 'image/png', width: 640, height: 480, ...over });
const settings = { searchMode: 'web', recency: 'week' };
const serp = (over = {}) => ({ hits: [], answer: null, knowledge: null, questions: [], ...over });

test('a pipeline search: url, title, host, site, snippet, an ISO date and the kept picture, nothing else', () => {
    const results = [
        { title: 'Titel 1', url: 'https://www.site1.nl/p', snippet: 'Snippet 1', date: 'Nov 30, 2026', position: 1, host: 'site1.nl', siteName: 'Site Een', score: 0.9, content: 'page text', excerpt: 'excerpt', markdown: 'md', keptImage: kept('a') },
        { title: 'Rapport', url: 'https://site2.nl/r.pdf', snippet: '', date: '', position: 2, host: 'site2.nl', published: '2026-11-02', kind: 'pdf', score: 0.4 },
    ];
    const card = cardFromPipeline({ query: 'begroting', settings, results, serp: serp(), knowledgeImage: null, now: NOW });
    assert.equal(card.query, 'begroting');
    assert.equal(card.mode, 'web');
    assert.equal(card.recency, 'week');
    assert.equal(card.searchedAt, '2026-12-07T10:00:00.000Z');
    assert.deepEqual(card.sources[0], {
        url: 'https://www.site1.nl/p', title: 'Titel 1', host: 'site1.nl', site: 'Site Een', snippet: 'Snippet 1', date: '2026-11-30',
        image: { url: '/api/storage/file/users/u1/images/a.png', width: 640, height: 480 },
    });
    assert.deepEqual(card.sources[1], { url: 'https://site2.nl/r.pdf', title: 'Rapport', host: 'site2.nl', date: '2026-11-02', kind: 'pdf' });
    const text = JSON.stringify(card);
    for (const leak of ['score', 'page text', 'excerpt', 'markdown', '"md"']) assert.ok(!text.includes(leak), `no ${leak} in the card`);
    assert.equal(card.photos, undefined);
});

test('a picture address that is not the member\'s own stored file is never copied', () => {
    const results = [
        { title: 'A', url: 'https://a.nl/', snippet: '', date: '', host: 'a.nl', keptImage: kept('x', { url: 'https://cdn.example/x.png' }) },
        { title: 'B', url: 'https://b.nl/', snippet: '', date: '', host: 'b.nl', keptImage: kept('y', { url: '/api/storage/file/../../etc' }) },
    ];
    const card = cardFromPipeline({ query: 'q', settings, results, serp: serp(), knowledgeImage: kept('k', { url: 'http://evil.example/k.png' }), now: NOW });
    assert.equal(card.sources[0].image, undefined);
    assert.equal(card.sources[1].image, undefined);
    assert.equal(card.photos, undefined);
    assert.ok(!JSON.stringify(card).includes('cdn.example'));
    assert.ok(!JSON.stringify(card).includes('evil.example'));
});

test('title and snippet are capped, a source without url or title is left out', () => {
    const results = [
        { title: 'T'.repeat(500), url: 'https://a.nl/', snippet: 'S'.repeat(900), date: '', host: 'a.nl' },
        { title: '', url: 'https://b.nl/', snippet: 's', date: '', host: 'b.nl' },
        { title: 'no url', url: 'javascript:alert(1)', snippet: 's', date: '', host: '' },
    ];
    const card = cardFromPipeline({ query: 'q', settings, results, serp: serp(), knowledgeImage: null, now: NOW });
    assert.equal(card.sources.length, 1);
    assert.equal(card.sources[0].title.length, 200);
    assert.equal(card.sources[0].snippet.length, 300);
});

test('the quick answer, else the knowledge panel, and the knowledge panel\'s kept picture as a photo', () => {
    const withAnswer = cardFromPipeline({
        query: 'q', settings, results: [{ title: 'A', url: 'https://a.nl/', snippet: '', date: '', host: 'a.nl' }],
        serp: serp({ answer: { title: 'Begroting', text: '€ 450 miljard', url: 'https://rijksoverheid.nl/b' }, knowledge: { title: 'K', text: 'k', url: '' } }),
        knowledgeImage: kept('k'), now: NOW,
    });
    assert.deepEqual(withAnswer.answer, { title: 'Begroting', text: '€ 450 miljard', url: 'https://rijksoverheid.nl/b' });
    assert.deepEqual(withAnswer.photos, [{ url: '/api/storage/file/users/u1/images/k.png', title: 'K', host: 'img.example', width: 640, height: 480 }]);
    const withKnowledge = cardFromPipeline({
        query: 'q', settings, results: [{ title: 'A', url: 'https://a.nl/', snippet: '', date: '', host: 'a.nl' }],
        serp: serp({ knowledge: { title: 'Rijksbegroting', text: 'Overheidsbegroting', url: 'https://nl.wikipedia.org/x' } }), knowledgeImage: null, now: NOW,
    });
    assert.deepEqual(withKnowledge.answer, { title: 'Rijksbegroting', text: 'Overheidsbegroting', url: 'https://nl.wikipedia.org/x' });
});

test('serpDateToIso: relative and absolute dates in English and Dutch, garbage is null', () => {
    assert.equal(serpDateToIso('3 days ago', NOW), '2026-12-04');
    assert.equal(serpDateToIso('1 hour ago', NOW), '2026-12-07');
    assert.equal(serpDateToIso('2 weeks ago', NOW), '2026-11-23');
    assert.equal(serpDateToIso('1 month ago', NOW), '2026-11-07');
    assert.equal(serpDateToIso('3 dagen geleden', NOW), '2026-12-04');
    assert.equal(serpDateToIso('5 Dec 2026', NOW), '2026-12-05');
    assert.equal(serpDateToIso('Nov 30, 2026', NOW), '2026-11-30');
    assert.equal(serpDateToIso('30 nov. 2026', NOW), '2026-11-30');
    assert.equal(serpDateToIso('5 mrt. 2025', NOW), '2025-03-05');
    assert.equal(serpDateToIso('2026-10-01', NOW), '2026-10-01');
    assert.equal(serpDateToIso('31 Feb 2026', NOW), null);
    assert.equal(serpDateToIso('gisteren rond de middag', NOW), null);
    assert.equal(serpDateToIso('', NOW), null);
    assert.equal(serpDateToIso('Page 1 of 2026', NOW), null);
});

test('a date Google gave as text that does not parse is kept as text', () => {
    const card = cardFromPipeline({ query: 'q', settings, results: [{ title: 'A', url: 'https://a.nl/', snippet: '', date: 'gisteren rond de middag', host: 'a.nl' }], serp: serp(), knowledgeImage: null, now: NOW });
    assert.equal(card.sources[0].date, undefined);
    assert.equal(card.sources[0].dateText, 'gisteren rond de middag');
});

test('the search service: the snippet cut from the page markdown, the site and date it sent, the pictures by hit index', () => {
    const results = [
        { title: 'Eerste', url: 'https://www.a.nl/x', score: 0.8, markdown: '# Kop\n\nDit is **vet** en [een link](https://x.nl) met ![plaatje](https://img.nl/p.png) tekst.\n\n| a | b |', metadata: { site: 'A-site', published: '2026-12-01', kind: 'pdf' } },
        { title: 'Tweede', url: 'https://b.nl/y', markdown: 'kort' },
        { title: 'Zonder url', markdown: 'x' },
    ];
    const card = cardFromService({ query: 'q', modeUsed: 'web', results, data: { answer: { title: 'Antwoord', text: '42', url: 'https://a.nl' } }, images: new Map([['1', kept('s')]]), now: NOW });
    assert.deepEqual(card.sources[0], { url: 'https://www.a.nl/x', title: 'Eerste', host: 'a.nl', site: 'A-site', snippet: 'Kop Dit is vet en een link met tekst. a b', date: '2026-12-01', kind: 'pdf' });
    assert.deepEqual(card.sources[1].image, { url: '/api/storage/file/users/u1/images/s.png', width: 640, height: 480 });
    assert.equal(card.sources.length, 2);
    assert.deepEqual(card.answer, { title: 'Antwoord', text: '42', url: 'https://a.nl/' });
    assert.ok(!JSON.stringify(card).includes('img.nl'));
});

test('plainSnippet keeps about 240 characters of plain text', () => {
    const out = plainSnippet(`## Heading\n\n${'woord '.repeat(100)}`);
    assert.ok(out.length <= 241);
    assert.ok(out.startsWith('Heading woord woord'));
    assert.ok(out.endsWith('…'));
});

test('an image search: photos with their page and host, no sources', () => {
    const rows = [
        { found: { title: 'Fiets', imageUrl: 'https://img.nl/f.jpg', thumbnailUrl: '', width: 1, height: 1, source: 'Shop', domain: 'shop.nl', link: 'https://shop.nl/fiets' }, kept: kept('f') },
        { found: { title: 'Ander', imageUrl: 'https://img.nl/g.jpg', thumbnailUrl: '', width: 1, height: 1, source: '', domain: '', link: 'ftp://x' }, kept: kept('g', { url: 'https://img.nl/g.jpg' }) },
    ];
    const card = cardFromImages('e-bike', rows, NOW);
    assert.equal(card.mode, 'images');
    assert.deepEqual(card.sources, []);
    assert.deepEqual(card.photos, [{ url: '/api/storage/file/users/u1/images/f.png', title: 'Fiets', pageUrl: 'https://shop.nl/fiets', host: 'shop.nl', width: 640, height: 480 }]);
});

test('addWebSearch refuses an empty card and cuts at WEB_SEARCH_CARD_MAX_SOURCES (0 = unlimited)', () => {
    let asked = 0;
    const card = (n) => ({ query: `q${asked++}`, mode: 'web', searchedAt: NOW.toISOString(), sources: Array.from({ length: n }, (_, i) => ({ url: `https://a.nl/${i}`, title: `T${i}`, host: 'a.nl' })) });
    const before = process.env.WEB_SEARCH_CARD_MAX_SOURCES;
    try {
        delete process.env.WEB_SEARCH_CARD_MAX_SOURCES;
        assert.equal(maxCardEntries(), 60);
        const list = [];
        assert.equal(addWebSearch(list, card(0)), null);
        assert.equal(addWebSearch(list, null), null);
        process.env.WEB_SEARCH_CARD_MAX_SOURCES = '5';
        const whole = card(3);
        assert.equal(addWebSearch(list, whole), whole);
        const cut = addWebSearch(list, card(3));
        assert.equal(cut.sources.length, 2, 'the second card is cut at the cap');
        assert.equal(list[1], cut);
        assert.equal(addWebSearch(list, card(1)), null, 'nothing left under the cap');
        assert.equal(list.length, 2);
        process.env.WEB_SEARCH_CARD_MAX_SOURCES = '0';
        const open = [];
        for (let i = 0; i < 10; i += 1) assert.ok(addWebSearch(open, card(10)));
        assert.equal(open.length, 10);
    } finally {
        if (before === undefined) delete process.env.WEB_SEARCH_CARD_MAX_SOURCES;
        else process.env.WEB_SEARCH_CARD_MAX_SOURCES = before;
    }
});

test('addWebSearch keeps a search asked again in the same turn once, so it does not use the cap twice', () => {
    const card = (query, mode = 'web') => ({ query, mode, searchedAt: NOW.toISOString(), sources: [{ url: 'https://a.nl/', title: 'A', host: 'a.nl' }] });
    const list = [];
    assert.ok(addWebSearch(list, card('Heat pumps')));
    assert.equal(addWebSearch(list, card('heat pumps')), null, 'the same search again adds nothing');
    assert.ok(addWebSearch(list, card('heat pumps', 'web_fast')), 'another mode is another search');
    assert.ok(addWebSearch(list, { ...card('heat pumps'), recency: 'week' }), 'another period is another search');
    assert.equal(list.length, 3);
});

test('a search the list holds takes the pictures its sources lacked: the held card is updated in place and returned', () => {
    const source = (url, image) => ({ url, title: url, host: 'a.nl', ...(image ? { image } : {}) });
    const pic = (name) => ({ url: `/api/storage/file/users/u1/images/${name}.png`, width: 10, height: 10 });
    const list = [];
    const first = { query: 'Nieuws', mode: 'web', searchedAt: NOW.toISOString(), sources: [source('https://a.nl/1', pic('a')), source('https://a.nl/2')] };
    const held = addWebSearch(list, first);
    const update = { ...first, query: 'nieuws', sources: [source('https://a.nl/1', pic('other')), source('https://a.nl/2', pic('b')), source('https://a.nl/3', pic('c'))] };
    assert.equal(addWebSearch(list, update), held);
    assert.equal(list.length, 1);
    assert.deepEqual(held.sources.map((s) => s.image?.url), ['/api/storage/file/users/u1/images/a.png', '/api/storage/file/users/u1/images/b.png'],
        'a picture it had stays; a source it did not hold is not added');
    assert.equal(addWebSearch(list, update), null, 'nothing new: nothing to send');
});

test('withPictures: a kept picture for the sources without one, only the member\'s own files, the same card when none', () => {
    const card = cardFromPipeline({
        query: 'q', settings, now: NOW, serp: serp(), knowledgeImage: null,
        results: [{ title: 'A', url: 'https://a.nl/', host: 'a.nl', keptImage: kept('a') }, { title: 'B', url: 'https://b.nl/', host: 'b.nl' }, { title: 'C', url: 'https://c.nl/', host: 'c.nl' }],
    });
    const images = new Map([['https://a.nl/', kept('x')], ['https://b.nl/', kept('b')], ['https://c.nl/', kept('c', { url: 'https://cdn.example/c.png' })]]);
    const updated = withPictures(card, images);
    assert.notEqual(updated, card);
    assert.deepEqual(updated.sources.map((s) => s.image?.url), ['/api/storage/file/users/u1/images/a.png', '/api/storage/file/users/u1/images/b.png', undefined]);
    assert.equal(card.sources[1].image, undefined, 'the first card is left as it was sent');
    assert.equal(withPictures(card, new Map()), card);
});

test('webResultsReceiver shows the card and then its update; webSearchesSettled waits for the update before the answer is stored', async () => {
    const list = [];
    const sent = [];
    const receive = webResultsReceiver(list, (card) => sent.push(structuredClone(card)));
    const card = { query: 'nieuws', mode: 'web', searchedAt: NOW.toISOString(), sources: [{ url: 'https://a.nl/', title: 'A', host: 'a.nl' }] };
    let resolve;
    const later = new Promise((r) => { resolve = r; });
    receive(card, later);
    assert.equal(sent.length, 1);
    let settled = false;
    const waiting = webSearchesSettled(list).then(() => { settled = true; });
    await new Promise((r) => setImmediate(r));
    assert.equal(settled, false, 'the store waits for the late pictures');
    resolve({ ...card, sources: [{ ...card.sources[0], image: { url: '/api/storage/file/users/u1/images/a.png', width: 1, height: 1 } }] });
    await waiting;
    assert.equal(sent.length, 2);
    assert.equal(sent[1].sources[0].image.url, '/api/storage/file/users/u1/images/a.png');
    assert.equal(list[0].sources[0].image.url, '/api/storage/file/users/u1/images/a.png', 'the stored list has the picture');
    receive({ ...card, query: 'ander' }, Promise.resolve(null));
    receive({ ...card, query: 'kapot' }, Promise.reject(new Error('late failed')));
    await webSearchesSettled(list);
    assert.equal(sent.length, 4, 'no update for none, and a failed one is only logged');
    await webSearchesSettled(null);
});

test('a result address longer than 2048 characters is dropped like an invalid one', () => {
    const long = `https://a.nl/${'x'.repeat(2100)}`;
    const card = cardFromPipeline({
        query: 'q', settings, now: NOW, knowledgeImage: kept('k'),
        results: [{ title: 'Long', url: long, snippet: '', date: '', host: 'a.nl' }, { title: 'Ok', url: 'https://b.nl/', snippet: '', date: '', host: 'b.nl' }],
        serp: serp({ answer: { text: 'a', url: long }, knowledge: { title: 'K', text: 'k', url: long } }),
    });
    assert.deepEqual(card.sources.map((s) => s.title), ['Ok']);
    assert.equal(card.answer.url, undefined);
    assert.equal(card.photos[0].pageUrl, undefined);
});

test('the search service: the knowledge panel\'s stored picture is a photo too', () => {
    const card = cardFromService({
        query: 'q', modeUsed: 'web', now: NOW, results: [{ title: 'A', url: 'https://a.nl/', markdown: 'x' }],
        data: { knowledge: { title: 'Rijksbegroting', text: 'Overheidsbegroting', url: 'https://nl.wikipedia.org/x' } },
        images: new Map([['knowledge', kept('k')]]),
    });
    assert.deepEqual(card.photos, [{ url: '/api/storage/file/users/u1/images/k.png', title: 'Rijksbegroting', host: 'img.example', pageUrl: 'https://nl.wikipedia.org/x', width: 640, height: 480 }]);
    const elsewhere = cardFromService({
        query: 'q', modeUsed: 'web', now: NOW, results: [{ title: 'A', url: 'https://a.nl/', markdown: 'x' }],
        data: { knowledge: { title: 'K', text: 'k' } }, images: new Map([['knowledge', kept('k', { url: 'https://cdn.example/k.png' })]]),
    });
    assert.equal(elsewhere.photos, undefined);
});

test('the search service: a source address loses its tracking parameters and fragment, other parameters stay', () => {
    const card = cardFromService({
        query: 'q', modeUsed: 'web', now: NOW, data: {},
        results: [{ title: 'Eerste', url: 'https://www.a.nl/x/?utm_source=feed&id=3#reviews', markdown: 'x' }],
    });
    assert.equal(card.sources[0].url, 'https://www.a.nl/x/?id=3');
});

test('one card lists a page once: the first spelling stays and takes the picture, date and snippet the other had', () => {
    const card = cardFromService({
        query: 'q', modeUsed: 'web', now: NOW, data: {},
        images: new Map([['2', kept('late')]]),
        results: [
            { title: 'Plek', url: 'https://www.reviews.example/place/1', markdown: '' },
            { title: 'Andere', url: 'https://other.example/a', markdown: 'ander' },
            { title: 'Plek weer', url: 'http://reviews.example/place/1/?utm_medium=x#top', markdown: 'De beste plek.', metadata: { published: '2026-12-01' } },
        ],
    });
    assert.deepEqual(card.sources.map((s) => s.title), ['Plek', 'Andere']);
    assert.equal(card.sources[0].url, 'https://www.reviews.example/place/1');
    assert.equal(card.sources[0].snippet, 'De beste plek.');
    assert.equal(card.sources[0].date, '2026-12-01');
    assert.equal(card.sources[0].image?.url, '/api/storage/file/users/u1/images/late.png');
});

test('withPictures finds a picture kept under another spelling of the source address', () => {
    const card = cardFromService({ query: 'q', modeUsed: 'web', now: NOW, data: {}, results: [{ title: 'A', url: 'https://a.nl/p?utm_source=x', markdown: '' }] });
    const updated = withPictures(card, new Map([['https://a.nl/p?utm_source=x', kept('a')]]));
    assert.equal(updated.sources[0].image?.url, '/api/storage/file/users/u1/images/a.png');
});

test('a kept picture whose address carries its focal point is on the card under its plain stored address', () => {
    const results = ['a', 'b'].map((name) => ({ title: name, url: `https://${name}.nl/p`, markdown: '' }));
    const card = cardFromService({ query: 'q', modeUsed: 'web', now: NOW, data: {}, results });
    const offCentre = kept('a', { url: `${kept('a').url}#focus=20,80` });
    const elsewhere = kept('b', { url: 'https://cdn.example/b.png#focus=20,80' });
    const updated = withPictures(card, new Map([['https://a.nl/p', offCentre], ['https://b.nl/p', elsewhere]]));
    assert.deepEqual(updated.sources.map((s) => s.image?.url), [kept('a').url, undefined]);
});
