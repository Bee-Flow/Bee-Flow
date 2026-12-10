'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pdfResourceLoader } = require('./documentPdfResources.mts');
const { collectAssetRefs } = require('../../appAssets.mts');
const { remapAssetRefs } = require('../../portableAssets.mts');
const { sanitizeContentForExport } = require('../../../templates/exportTemplate');

const LOGO = 'https://static.example.test/logo.png';
const content = `<style>@font-face { font-family: Poppins; src: url("asset:poppins") }
main { font-family: Poppins; background: url(https://static.example.test/unlisted.png) }</style>
<img src="asset:brand"><img src="${LOGO}"><img src="https://static.example.test/other.png">`;
const step = {
    kind: 'generate_document', contentFormat: 'html', format: 'pdf',
    content: { kind: 'static', value: content }, allowedImageUrls: [LOGO],
};

test('a PDF embeds declared app images and fonts and only fetches exact approved image URLs', async () => {
    const calls = [];
    const load = pdfResourceLoader({}, step, {
        asset: async (id) => {
            calls.push(id);
            return { mime: id === 'poppins' ? 'font/woff2' : 'image/png', bytes: Buffer.from(id) };
        },
        image: async (url) => {
            calls.push(url);
            return { mime: 'image/png', bytes: Buffer.from('remote logo') };
        },
    });
    const output = await load(`${content}<img src="asset:dynamic-private-id"><script>doNotRun()</script>`);
    const markup = sanitizeContentForExport(output.html);
    assert.deepEqual(calls, ['brand', LOGO, 'poppins']);
    assert.equal(markup.match(/src="data:image\/png;base64,/g)?.length, 2);
    assert.doesNotMatch(markup, /https:|<script/);
    assert.match(output.css, /@font-face.*data:font\/woff2;base64,/);
    assert.doesNotMatch(output.css, /https:/);
});

test('PDF image and font asset references travel with a copied definition', () => {
    const copy = structuredClone(step);
    assert.deepEqual([...collectAssetRefs(copy).keys()], ['poppins', 'brand']);
    assert.equal(remapAssetRefs(copy, new Map([['brand', 'new-brand'], ['poppins', 'new-font']])).remapped, 2);
    assert.deepEqual([...collectAssetRefs(copy).keys()], ['new-font', 'new-brand']);
});
