'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { pageText, decodeHtml, _internals } = require('./pageText');

const ARTICLE = `<!doctype html><html lang="nl"><head><title>Artikel 38A | Wetten</title>
<meta name="description" content="Regels  voor veilig werken">
<meta property="og:site_name" content="wetten.overheid.nl">
<link rel="canonical" href="https://wetten.overheid.nl/38a">
<script type="application/ld+json">{"@type":"Article","datePublished":"2025-03-14T10:00:00+01:00","dateModified":"2025-06-01"}</script>
</head><body><form id="aspnetForm"><header><nav><a href="/">Home</a></nav></header>
<div id="cookie-banner">Wij gebruiken cookies <button>Akkoord</button></div>
<main><article><header><h1>Artikel 38A</h1></header>
<p>De werkgever draagt zorg voor een <b>veilige</b> werkplek.</p>
<ol><li>Eerste lid.</li><li>Tweede <a href="#">lid</a>.<ul><li>onderdeel a</li></ul></li></ol>
<table><tr><th>Klasse</th><th>Waarde</th></tr><tr><td>A</td><td>10 | 12</td></tr></table>
<pre>  code   regel
 twee</pre><img src="x.png" alt="Schema van de ventilatie in een werkruimte"></article></main>
<aside>Gerelateerd</aside><footer>Colofon</footer></form></body></html>`;

test('metadata: title, description, site, dates from JSON-LD, language, canonical', () => {
    const r = pageText(ARTICLE);
    assert.deepStrictEqual({ ...r, text: undefined }, {
        title: 'Artikel 38A | Wetten', description: 'Regels voor veilig werken', siteName: 'wetten.overheid.nl',
        published: '2025-03-14', modified: '2025-06-01', lang: 'nl', canonical: 'https://wetten.overheid.nl/38a', image: '', icon: '', text: undefined,
    });
});

test('structure kept: headings, nested lists, tables, code, a described image; chrome dropped even inside a page-wide form', () => {
    const { text } = pageText(ARTICLE);
    assert.match(text, /^# Artikel 38A\n\nDe werkgever draagt zorg voor een veilige werkplek\./);
    assert.match(text, /1\. Eerste lid\.\n2\. Tweede lid\.\n {2}- onderdeel a/);
    assert.match(text, /\| Klasse \| Waarde \|\n\| --- \| --- \|\n\| A \| 10 \/ 12 \|/);
    assert.match(text, /```\n {2}code {3}regel\n twee\n```/);
    assert.match(text, /\[image: Schema van de ventilatie in een werkruimte\]/);
    for (const gone of ['Home', 'cookies', 'Akkoord', 'Gerelateerd', 'Colofon']) assert.ok(!text.includes(gone), gone);
});

test('scope main picks the landmark; scope full keeps the body but still drops the chrome', () => {
    const html = '<html><body><div>Intro buiten de main met wat tekst.</div><main><p>' + 'Inhoud. '.repeat(60) + '</p></main><footer>voet</footer></body></html>';
    assert.ok(!pageText(html, { scope: 'main' }).text.includes('Intro buiten'));
    const full = pageText(html, { scope: 'full' }).text;
    assert.ok(full.includes('Intro buiten'));
    assert.ok(!full.includes('voet'));
});

test('without landmarks the block with the most paragraph text is the content', () => {
    const html = `<html><body><div class="menu">${'<a>link</a> '.repeat(80)}</div><div class="post">${'<p>Een lange alinea over het onderwerp met genoeg woorden.</p>'.repeat(15)}</div><div class="side"><p>kort</p></div></body></html>`;
    const { text } = pageText(html);
    assert.match(text, /^Een lange alinea/);
    assert.ok(!text.includes('link') && !text.includes('kort'));
});

test('a date only counts when it is one', () => {
    assert.strictEqual(_internals.isoDate('2024-02-30T00:00:00Z'), '2024-03-01');
    assert.strictEqual(_internals.isoDate('gisteren'), '');
    assert.strictEqual(_internals.isoDate('1970-01-01'), '');
    assert.strictEqual(_internals.isoDate(''), '');
});

test('a JSON-LD value is read with or without spaces around the colon, 6 to 40 characters', () => {
    assert.strictEqual(_internals.quotedValueOf('"datePublished":"2025-03-14"', 'datePublished'), '2025-03-14');
    assert.strictEqual(_internals.quotedValueOf('"datePublished" :\n  "2025-03-14T10:00:00Z",', 'datePublished'), '2025-03-14T10:00:00Z');
    assert.strictEqual(_internals.quotedValueOf('"datePublished": 2025', 'datePublished'), '', 'not a string');
    assert.strictEqual(_internals.quotedValueOf('"datePublished": "2025"', 'datePublished'), '', 'too short');
    assert.strictEqual(_internals.quotedValueOf('"datePublished": "2025-03-14', 'datePublished'), '', 'no closing quote');
    assert.strictEqual(_internals.quotedValueOf('"datePublished"', 'datePublished'), '');
});

test('decodeHtml: header charset, <meta> charset, byte-order mark, UTF-8 by default', () => {
    const latin = Buffer.from('<p>Caf\xe9 \x80 5</p>', 'latin1');
    assert.strictEqual(decodeHtml(latin, 'text/html; charset=windows-1252'), '<p>Café € 5</p>');
    const meta = Buffer.from('<meta charset="iso-8859-1"><p>Caf\xe9</p>', 'latin1');
    assert.ok(decodeHtml(meta, 'text/html').includes('Café'));
    const equiv = Buffer.from('<meta http-equiv="Content-Type" content="text/html; charset=ISO-8859-1"><p>\xe9</p>', 'latin1');
    assert.ok(decodeHtml(equiv, '').includes('é'));
    assert.strictEqual(decodeHtml(Buffer.from('﻿Café', 'utf8'), 'text/html; charset=iso-8859-1'), 'Café', 'the byte-order mark wins');
    assert.strictEqual(decodeHtml(Buffer.from('Café', 'utf8'), 'text/html; charset=bogus-charset'), 'Café');
});

test('the page picture: og:image, else twitter:image, resolved against the page, https only', () => {
    const head = (meta) => `<html><head>${meta}</head><body><p>Tekst.</p></body></html>`;
    const base = 'https://news.test/a/artikel';
    assert.strictEqual(pageText(head('<meta property="og:image" content="/img/hero.jpg">'), { baseUrl: base }).image, 'https://news.test/img/hero.jpg');
    assert.strictEqual(pageText(head('<meta property="og:image" content="pic.png">'), { baseUrl: base }).image, 'https://news.test/a/pic.png');
    assert.strictEqual(pageText(head('<meta name="twitter:image" content="https://cdn.test/t.webp">'), { baseUrl: base }).image, 'https://cdn.test/t.webp');
    assert.strictEqual(pageText(head('<meta property="og:image" content="http://cdn.test/plain.jpg">'), { baseUrl: base }).image, '', 'http is dropped');
    assert.strictEqual(pageText(head('<meta property="og:image" content="/img/hero.jpg">'), { baseUrl: 'http://news.test/a' }).image, '', 'relative on an http page is http');
    assert.strictEqual(pageText(head('<meta property="og:image" content="/img/hero.jpg">')).image, '', 'relative without a base is nothing');
    assert.strictEqual(pageText(head('<meta property="og:image" content="javascript:alert(1)">'), { baseUrl: base }).image, '');
});
