/**
 * The sources of an Investigate run (./researchSources.mts): address normalising, the scanners, the citation check,
 * the read-pages card and the writer's source list.
 *
 * Run: cd server && node --test usecases/ai/directChat/research/researchSources.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    normaliseUrl, collectUrls, markdownLinks, citationCheck, readPagesCard, sourceList, sourceCounts, cardUrls,
} = require('./researchSources.mts');

test('normaliseUrl: one spelling per page, http(s) only', () => {
    assert.equal(normaliseUrl('https://WWW.Example.com/a/b/?utm_source=x&id=2#top'), normaliseUrl('https://www.example.com/a/b?id=2'));
    assert.equal(normaliseUrl('ftp://example.com/x'), null);
    assert.equal(normaliseUrl('not a url'), null);
    assert.equal(normaliseUrl(`https://example.com/${'a'.repeat(3000)}`), null);
});

test('collectUrls: balanced parentheses kept, trailing punctuation dropped, no duplicates', () => {
    const text = 'See https://en.wikipedia.org/wiki/Tax_(law). Also (https://example.com/a), and https://example.com/a again: https://x.nl/b?c=1!';
    assert.deepEqual(collectUrls(text), [
        'https://en.wikipedia.org/wiki/Tax_(law)', 'https://example.com/a', 'https://x.nl/b?c=1',
    ]);
    assert.deepEqual(collectUrls(''), []);
});

test('markdownLinks: the http(s) targets of [text](url)', () => {
    const text = 'Rate is 9% ([Belastingdienst](https://www.belastingdienst.nl/btw)) and [file](attachment:abc) [x](http://a.nl/p).';
    assert.deepEqual(markdownLinks(text), ['https://www.belastingdienst.nl/btw', 'http://a.nl/p']);
});

test('citationCheck: counts, matches on the normalised address, at most 10 unmatched', () => {
    const seen = new Set([normaliseUrl('https://www.belastingdienst.nl/btw')]);
    const answer = '[A](https://www.belastingdienst.nl/btw/) ' + Array.from({ length: 12 }, (_, i) => `[B${i}](https://made.up/${i})`).join(' ');
    const r = citationCheck(answer, seen);
    assert.equal(r.links, 13);
    assert.equal(r.matched, 1);
    assert.equal(r.unmatched.length, 10);
    assert.equal(r.unmatched[0], 'https://made.up/0');
});

test('readPagesCard leaves out addresses a card already holds; null when nothing is left', () => {
    const now = new Date('2026-12-10T10:00:00Z');
    const carded = cardUrls([{ sources: [{ url: 'https://a.nl/x', title: 'A' }] }]);
    const card = readPagesCard('What is it?', ['https://a.nl/x/', 'https://www.b.nl/y', 'https://www.b.nl/y'], now, carded);
    assert.equal(card.mode, 'web');
    assert.equal(card.query, 'What is it?');
    assert.deepEqual(card.sources.map((s) => s.url), ['https://www.b.nl/y']);
    assert.equal(card.sources[0].title, 'b.nl');
    assert.equal(readPagesCard('q', ['https://a.nl/x'], now, carded), null);
});

test('sourceList: pages read first, then addresses in the notes, then other results; counts', () => {
    const run = {
        readUrls: new Set(['https://read.nl/1']),
        readFiles: new Set(['Jaarrekening.pdf']),
        snapshot: { steps: [{ findings: 'Per https://notes.nl/2 the rate is 9%.' }] },
    };
    const cards = [{ sources: [{ url: 'https://card.nl/3', title: 'Card page' }, { url: 'https://read.nl/1', title: 'Read page' }] }];
    const list = sourceList(run, cards);
    assert.deepEqual(list.map((s) => s.url), ['https://read.nl/1', 'https://notes.nl/2', 'https://card.nl/3']);
    assert.deepEqual(list.map((s) => s.n), [1, 2, 3]);
    assert.equal(list[0].title, 'Read page');
    assert.deepEqual(sourceCounts(run, cards), { found: 2, read: 2 });
    assert.equal(sourceList(run, cards, 1).length, 1);
});
