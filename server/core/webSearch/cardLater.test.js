'use strict';

/**
 * The icons of a card's sites and the card's one update after the text (core/webSearch/cardLater.mts, and the
 * icon rules of ./searchCard.mts): only an own stored address becomes an icon, the sources of a site share it, and
 * the update reaches the chat and the stored answer like the late pictures do.
 *
 * Run: cd server && node --test core/webSearch/cardLater.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cardFromPipeline, withIcons, addWebSearch, webResultsReceiver, webSearchesSettled } = require('./searchCard.mts');
const { cardIconsLater, cardLater } = require('./cardLater.mts');
const { createIconMemo } = require('./siteIcons.mts');
const { PNG_HEAD, answer, web, fakeStorage } = require('./webCopies.fixture');

const NOW = new Date('2026-12-08T10:00:00Z');
const own = (name) => `/api/storage/file/users/u1/images/${name}`;
const hit = (url, over = {}) => ({ title: `Page ${url}`, url, snippet: 's', date: '', ...over });
const cardOf = (results, query = 'q') => cardFromPipeline({ query, settings: { searchMode: 'web' }, results, serp: {}, now: NOW });
const three = () => cardOf([hit('https://www.a.example/1'), hit('https://b.example/x'), hit('https://a.example/2')]);

test('withIcons: the stored icon of a site on every source of that site; the same card when there is none', () => {
    const card = three();
    const updated = withIcons(card, new Map([['a.example', own('web-icon-aa.ico')]]));
    assert.deepEqual(updated.sources.map((s) => s.icon), [own('web-icon-aa.ico'), undefined, own('web-icon-aa.ico')]);
    assert.equal(card.sources[0].icon, undefined, 'the first card is left as it was');
    assert.equal(withIcons(card, new Map()), card);
    assert.equal(withIcons(card, new Map([['c.example', own('x.png')]])), card);
    // A source that has its icon keeps it.
    assert.equal(withIcons(updated, new Map([['a.example', own('other.png')]])), updated);
});

test('withIcons: an address that is not the member\'s own stored file never becomes an icon', () => {
    const card = three();
    for (const address of ['https://a.example/favicon.ico', '//cdn.example/i.png', '/api/storage/file/../secrets', '/api/other/x.png', 'data:image/png;base64,AAAA', `${own('a.png')}?x=1`, '', 7, null]) {
        assert.equal(withIcons(card, new Map([['a.example', address]])), card, String(address));
    }
});

test('a search the list holds takes the icons its sources lacked, by site: the held card is updated in place', () => {
    const list = [];
    const first = three();
    assert.equal(addWebSearch(list, first), first);
    assert.equal(addWebSearch(list, three()), null, 'nothing new: no update');
    const merged = addWebSearch(list, withIcons(three(), new Map([['b.example', own('web-icon-bb.png')]])));
    assert.equal(merged, first);
    assert.deepEqual(list[0].sources.map((s) => s.icon), [undefined, own('web-icon-bb.png'), undefined]);
    assert.equal(list.length, 1);
});

test('cardIconsLater: the icon a read page declared is asked for its site, else the site\'s own; kept for the member only', async () => {
    const site = web(() => answer(PNG_HEAD));
    const deps = { fetchImpl: site.fetchImpl, storage: fakeStorage(), memo: createIconMemo() };
    const pages = [{ url: 'https://www.a.example/1', pageIcon: 'https://static.a.example/icon-64.png' }, { url: 'https://a.example/2', pageIcon: 'https://static.a.example/other.png' }, { url: 'https://b.example/x' }];
    const icons = await cardIconsLater(three(), { owner: { userId: 'u1' }, pages, deps });
    assert.deepEqual(site.asked.map((a) => a.url).sort(), ['https://b.example/favicon.ico', 'https://static.a.example/icon-64.png']);
    assert.deepEqual([...icons.keys()], ['a.example', 'b.example']);
    for (const owner of [null, { userId: 'u1', incognito: true }]) {
        assert.equal(cardIconsLater(three(), { owner, pages, deps }), null);
    }
    assert.equal(site.asked.length, 2);
});

test('cardLater: one update with the late pictures and the icons; null when nothing is on its way or nothing came', async () => {
    const card = three();
    assert.equal(cardLater(card, null, null), null);
    assert.equal(await cardLater(card, Promise.resolve(new Map()), Promise.resolve(new Map())), null);
    const picture = { url: own('web-11.png'), host: 'a.example', bytes: 10, mimeType: 'image/png', width: 64, height: 64 };
    const seen = [];
    const updated = await cardLater(card, Promise.resolve(new Map([['https://b.example/x', picture]])), Promise.resolve(new Map([['a.example', own('web-icon-aa.ico')]])), (c) => seen.push(c));
    assert.equal(updated.sources[1].image.url, own('web-11.png'));
    assert.deepEqual(updated.sources.map((s) => s.icon), [own('web-icon-aa.ico'), undefined, own('web-icon-aa.ico')]);
    assert.deepEqual(seen, [updated]);
    const iconsOnly = await cardLater(card, null, Promise.resolve(new Map([['b.example', own('web-icon-bb.png')]])));
    assert.equal(iconsOnly.sources[1].icon, own('web-icon-bb.png'));
});

test('cardLater: a part that fails costs only itself', async () => {
    const card = three();
    const updated = await cardLater(card, Promise.reject(new Error('pictures down')), Promise.resolve(new Map([['a.example', own('web-icon-aa.ico')]])));
    assert.equal(updated.sources[0].icon, own('web-icon-aa.ico'));
    assert.equal(await cardLater(card, null, Promise.reject(new Error('icons down'))), null);
});

test('the chat gets the card at once and its icons as an update of the same card; the stored answer has them', async () => {
    const list = [];
    const sent = [];
    const card = three();
    let release;
    const icons = new Promise((resolve) => { release = resolve; });
    webResultsReceiver(list, (c) => sent.push(JSON.parse(JSON.stringify(c))))(card, cardLater(card, null, icons));
    assert.equal(sent.length, 1, 'the first card does not wait for icons');
    assert.ok(sent[0].sources.every((s) => !s.icon));
    release(new Map([['a.example', own('web-icon-aa.ico')], ['b.example', 'https://b.example/favicon.ico']]));
    await webSearchesSettled(list);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1].sources.map((s) => s.icon), [own('web-icon-aa.ico'), undefined, own('web-icon-aa.ico')]);
    assert.deepEqual(list[0].sources.map((s) => s.icon), [own('web-icon-aa.ico'), undefined, own('web-icon-aa.ico')]);
    assert.ok(!JSON.stringify(list).includes('favicon'));
});
