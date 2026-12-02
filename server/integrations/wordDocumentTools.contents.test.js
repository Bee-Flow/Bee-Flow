'use strict';
/**
 * create_word_document says what the file contains, counted from the built
 * .docx, so the chat never has to guess whether a footer or a table is in it.
 * Run: node --require ./testUtils/registerFeatures.js --test integrations/wordDocumentTools.contents.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const JSZip = require('jszip');

const { buildWordDocument } = require('./wordDocumentTools');
const { describeDocxFacts, readDocxFacts } = require('../core/documents/docxFacts.mts');

const BODY = '## Intro\n\ntekst\n\n- a\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |\n';

async function footerXml(buffer) {
    const zip = await JSZip.loadAsync(buffer);
    const names = Object.keys(zip.files).filter((n) => /^word\/footer\d*\.xml$/.test(n));
    return (await Promise.all(names.map((n) => zip.file(n).async('string')))).join('\n');
}

test('page numbers: the footer has the PAGE field and the summary says so', async () => {
    const res = await buildWordDocument({ title: 'T', markdown: BODY }, {});
    assert.match(await footerXml(res.buffer), /instr="PAGE"/);
    assert.match(res.summary, /page number in the footer/);
    assert.match(res.summary, /^A4,/);
    assert.match(res.summary, /1 table \(2 rows in all\)/);
    assert.match(res.summary, /1 list/);
    assert.match(res.summary, /no header/);
    assert.strictEqual(res.extra.contents.pageNumbers, true);
});

test('pageNumbers:false: no PAGE field in the footer and the summary says so', async () => {
    const res = await buildWordDocument({ title: 'T', markdown: BODY, pageNumbers: false }, {});
    assert.doesNotMatch(await footerXml(res.buffer), /PAGE/);
    assert.match(res.summary, /no page numbers/);
    assert.doesNotMatch(res.summary, /page number in the footer/);
});

test('a document without tables or lists says there are none', async () => {
    const res = await buildWordDocument({ title: 'T', markdown: 'alleen tekst' }, {});
    assert.match(res.summary, /^A4, 1 heading, no tables/, 'only the title');
    assert.match(res.summary, /no tables/);
    assert.match(res.summary, /no lists/);
});

test('inputs the writer has no field for are reported as not included', async () => {
    const res = await buildWordDocument({ title: 'T', markdown: 'x', tableOfContents: true, titleColor: '#ff0000', orientation: '' }, {});
    assert.match(res.summary, /Not included: tableOfContents; titleColor/);
    assert.doesNotMatch(res.summary, /orientation/);
    const clean = await buildWordDocument({ title: 'T', markdown: 'x' }, {});
    assert.doesNotMatch(clean.summary, /Not included/);
});

test('a remote image that is not embedded is reported', async () => {
    const res = await buildWordDocument({ title: 'T', markdown: 'x\n\n![logo](https://example.org/a.png)\n' }, {});
    assert.match(res.summary, /Not included: 1 of 1 images/);
});

test('describeDocxFacts: header, footer text, images and the AI notice', () => {
    const sentence = describeDocxFacts({
        pageSize: 'A4', headings: 2, lists: 0, tables: 0, tableRows: 0, images: 1,
        pageNumbers: true, footerText: 'Acme BV', headerText: 'Offerte',
    }, { aiNotice: true });
    assert.strictEqual(sentence, 'A4, 2 headings, no tables, no lists, 1 image, page number in the footer, footer text "Acme BV", header text "Offerte", AI-generated notice at the end');
});

test('readDocxFacts reads a plain package without a footer as no page numbers', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document xmlns:w="x"><w:body><w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>');
    const facts = await readDocxFacts(await zip.generateAsync({ type: 'nodebuffer' }));
    assert.strictEqual(facts.pageSize, 'Letter');
    assert.strictEqual(facts.pageNumbers, false);
});

test('an embedded image is counted and not reported as missing', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const res = await buildWordDocument({ title: 'T', markdown: `x\n\n![i](${png})\n` }, {});
    assert.match(res.summary, /1 image,/);
    assert.doesNotMatch(res.summary, /Not included/);
});
