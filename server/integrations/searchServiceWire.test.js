'use strict';

/**
 * The own search route's answer in the search service's wire shape
 * (integrations/searchServiceWire.js): a hit's picture rides along as an
 * address for the client, Google's first, else the page's og:image.
 *
 * Run: cd server && node --test integrations/searchServiceWire.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { searchServiceWeb, _internals } = require('./searchServiceWire');

const hit = (over = {}) => ({ title: 'T', url: 'https://a.test/', snippet: 's', date: '', position: 1, host: 'a.test', image: '', ...over });

test('a hit carries its picture: Google\'s, else the page\'s, else null', () => {
    assert.equal(_internals.wireResult(hit({ image: 'https://g.test/1.png', pageImage: 'https://a.test/og.png' }), 0, 1).image, 'https://g.test/1.png');
    assert.equal(_internals.wireResult(hit({ pageImage: 'https://a.test/og.png' }), 0, 1).image, 'https://a.test/og.png');
    assert.equal(_internals.wireResult(hit(), 0, 1).image, null);
});

test('the knowledge panel keeps its picture on the wire', async () => {
    const knowledge = { title: 'Tulp', text: 'Bloem', url: '', image: 'https://kg.test/t.png' };
    const out = await searchServiceWeb({ query: 'tulp' }, { apiKey: 'k' }, async () => ({
        results: [hit({ image: 'https://g.test/1.png' })], serp: { hits: [], answer: null, knowledge, questions: [] },
    }));
    assert.equal(out.knowledge?.image, 'https://kg.test/t.png');
    assert.equal(out.results[0].image, 'https://g.test/1.png');
});
