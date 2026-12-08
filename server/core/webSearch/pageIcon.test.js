'use strict';

/**
 * The icon a web page declares for its site (core/webSearch/pageIcon.mts): which <link> counts, which of several is
 * taken, and that only an https address of a raster icon comes out.
 *
 * Run: cd server && node --test core/webSearch/pageIcon.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const cheerio = require('cheerio');
const { declaredIcon } = require('./pageIcon.mts');
const { pageText, pageImageOf } = require('./pageText');

const PAGE = 'https://www.site.example/news/story';
const icon = (head, base = PAGE) => declaredIcon(cheerio.load(`<html><head>${head}</head><body><p>Text</p></body></html>`), base);

test('the icon a page declares, resolved against the page address', () => {
    assert.equal(icon('<link rel="icon" href="/img/icon.png">'), 'https://www.site.example/img/icon.png');
    assert.equal(icon('<link rel="shortcut icon" href="favicon.ico">'), 'https://www.site.example/news/favicon.ico');
    assert.equal(icon('<link rel="SHORTCUT ICON" href="//cdn.site.example/f.ico">'), 'https://cdn.site.example/f.ico');
    assert.equal(icon('<link rel="apple-touch-icon" href="https://static.site.example/touch.png#x">'), 'https://static.site.example/touch.png');
    assert.equal(icon('<link rel="apple-touch-icon-precomposed" href="/t.png">'), 'https://www.site.example/t.png');
});

test('of several icons the one nearest a small tile is taken: not the tiny one, not the huge one', () => {
    const several = '<link rel="icon" sizes="16x16" href="/16.png"><link rel="icon" sizes="32x32" href="/32.png">'
        + '<link rel="apple-touch-icon" sizes="180x180" href="/180.png"><link rel="icon" sizes="512x512" href="/512.png">';
    assert.equal(icon(several), 'https://www.site.example/32.png');
    assert.equal(icon('<link rel="icon" sizes="16x16" href="/16.png"><link rel="apple-touch-icon" href="/touch.png">'), 'https://www.site.example/touch.png');
    assert.equal(icon('<link rel="icon" sizes="16x16 48x48" href="/multi.ico"><link rel="icon" sizes="192x192" href="/192.png">'), 'https://www.site.example/multi.ico');
    assert.equal(icon('<link rel="icon" sizes="16x16" href="/16.png">'), 'https://www.site.example/16.png', 'a tiny icon is better than none');
    assert.equal(icon('<link rel="apple-touch-icon" href="/touch.png"><link rel="icon" href="/plain.ico">'), 'https://www.site.example/plain.ico', 'an icon without a size is the tab icon');
});

test('no vector icon, no inline data, no plain http, no other kind of link', () => {
    assert.equal(icon('<link rel="icon" type="image/svg+xml" href="/icon.png">'), '');
    assert.equal(icon('<link rel="icon" href="/icon.svg?v=2">'), '');
    assert.equal(icon('<link rel="mask-icon" href="/mask.png" color="#000">'), '');
    assert.equal(icon('<link rel="icon" href="data:image/png;base64,iVBORw0KGgo=">'), '');
    assert.equal(icon('<link rel="icon" href="http://www.site.example/icon.png">'), '');
    assert.equal(icon('<link rel="icon" href="https://user:pw@www.site.example/icon.png">'), '');
    assert.equal(icon('<link rel="stylesheet" href="/icon.css"><link rel="icon">'), '');
    assert.equal(icon(''), '');
    // A vector icon next to a raster one: the raster one.
    assert.equal(icon('<link rel="icon" type="image/svg+xml" href="/i.svg"><link rel="icon" href="/i.png">'), 'https://www.site.example/i.png');
});

test('a relative icon of a page without a usable address is nothing', () => {
    assert.equal(icon('<link rel="icon" href="/icon.png">', ''), '');
    assert.equal(icon('<link rel="icon" href="/icon.png">', 'http://plain.example/'), '');
});

test('a fetched page carries its declared icon next to its picture', () => {
    const html = '<html><head><title>T</title><link rel="icon" href="/fav.png"><meta property="og:image" content="/og.png"></head><body><main><p>Hello there.</p></main></body></html>';
    const page = pageText(html, { baseUrl: PAGE });
    assert.equal(page.icon, 'https://www.site.example/fav.png');
    assert.equal(page.image, 'https://www.site.example/og.png');
    assert.equal(pageText('<p>No head</p>', { baseUrl: PAGE }).icon, '');
    assert.equal(pageImageOf(html, PAGE), 'https://www.site.example/og.png');
});
