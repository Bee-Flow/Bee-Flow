'use strict';

/**
 * One key per page (core/webSearch/pageKey.mts): the same page under two
 * spellings is one source.
 *
 * Run: cd server && node --test core/webSearch/pageKey.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeResultUrl, samePageKey, resultHost } = require('./pageKey.mts');

test('normalizeResultUrl drops tracking parameters and the fragment, keeps the rest, refuses other schemes', () => {
    assert.equal(normalizeResultUrl('https://example.com/a/?utm_source=x&id=3#top'), 'https://example.com/a/?id=3');
    assert.equal(normalizeResultUrl('https://example.com/'), 'https://example.com/');
    assert.equal(normalizeResultUrl('javascript:alert(1)'), '');
    assert.equal(normalizeResultUrl('ftp://example.com/x'), '');
    assert.equal(normalizeResultUrl(null), '');
});

test('samePageKey: scheme, www, trailing slash, fragment and tracking parameters do not make another page; other parameters do', () => {
    const key = samePageKey('https://www.Review.example/place/1/?utm_source=a#reviews');
    assert.equal(key, 'review.example/place/1');
    assert.equal(samePageKey('http://review.example/place/1'), key);
    assert.notEqual(samePageKey('https://forum.example/t?id=3'), samePageKey('https://forum.example/t?id=4'));
    assert.equal(samePageKey('not a url'), '');
});

test('resultHost: the host without www, lower case', () => {
    assert.equal(resultHost('https://WWW.News.example/a'), 'news.example');
    assert.equal(resultHost('mailto:x@y.z'), '');
});
