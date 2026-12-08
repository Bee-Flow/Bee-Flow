'use strict';

/**
 * Which results a search keeps and in what order (core/webSearch/hostRules.mts):
 * at most a few per site, and social posts below the informative pages.
 *
 * Run: cd server && node --test core/webSearch/hostRules.test.js
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { maxPerHost, demotedHosts, isDemoted, demoteLowValue, DEFAULT_DEMOTED_HOSTS } = require('./hostRules.mts');

afterEach(() => {
    delete process.env.WEB_SEARCH_MAX_PER_HOST;
    delete process.env.WEB_SEARCH_DEMOTED_HOSTS;
});

test('maxPerHost: 2 by default, WEB_SEARCH_MAX_PER_HOST sets it, 0 = unlimited', () => {
    assert.equal(maxPerHost(), 2);
    process.env.WEB_SEARCH_MAX_PER_HOST = '4';
    assert.equal(maxPerHost(), 4);
    process.env.WEB_SEARCH_MAX_PER_HOST = '0';
    assert.equal(maxPerHost(), 0);
});

test('isDemoted: social posts and short videos, subdomains included; other pages and normal videos are not', () => {
    assert.ok(isDemoted('https://www.instagram.com/p/abc/'));
    assert.ok(isDemoted('https://m.facebook.com/page'));
    assert.ok(isDemoted('https://x.com/someone/status/1'));
    assert.ok(isDemoted('https://nl.pinterest.com/pin/1'));
    assert.ok(isDemoted('https://www.pinterest.co.uk/pin/1'));
    assert.ok(isDemoted('https://www.youtube.com/shorts/abc'));
    assert.ok(!isDemoted('https://www.youtube.com/watch?v=abc'));
    assert.ok(!isDemoted('https://box.com/x'));
    assert.ok(!isDemoted('https://notpinterest.com/x'));
    assert.ok(!isDemoted('https://news.example/a'));
    assert.ok(!isDemoted('not a url'));
});

test('WEB_SEARCH_DEMOTED_HOSTS extends the built-in list', () => {
    process.env.WEB_SEARCH_DEMOTED_HOSTS = ' reddit.com , https://www.quora.com/ ';
    assert.deepEqual(demotedHosts(), [...DEFAULT_DEMOTED_HOSTS, 'reddit.com', 'quora.com']);
    assert.ok(isDemoted('https://old.reddit.com/r/x'));
    assert.ok(isDemoted('https://quora.com/q'));
});

test('demoteLowValue moves demoted results below the others, keeps each group in order, removes nothing', () => {
    const list = ['https://instagram.com/p/1', 'https://news.example/a', 'https://tiktok.com/v/2', 'https://city.example/b'];
    assert.deepEqual(demoteLowValue(list, (u) => u), ['https://news.example/a', 'https://city.example/b', 'https://instagram.com/p/1', 'https://tiktok.com/v/2']);
});
