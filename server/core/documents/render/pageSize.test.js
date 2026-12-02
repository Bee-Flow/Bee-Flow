/**
 * pageSize: the paper size of a Word document, A4 unless configured.
 * Run: cd server && node --test core/documents/render/pageSize.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const JSZip = require('jszip');
const { documentPageSize } = require('./pageSize.mts');
const { renderDocument } = require('./documentRenderer');
const { buildDocument } = require('../office/officegen');

test('A4 by default, Letter only when asked, anything else is A4', () => {
    assert.deepStrictEqual(documentPageSize({}), { name: 'A4', width: 11906, height: 16838 });
    assert.strictEqual(documentPageSize({ DOCUMENT_PAGE_SIZE: ' letter ' }).width, 12240);
    assert.strictEqual(documentPageSize({ DOCUMENT_PAGE_SIZE: 'A3' }).name, 'A4');
});

async function pgSz(buffer) {
    const zip = await JSZip.loadAsync(buffer);
    const xml = await zip.file('word/document.xml').async('string');
    return /<w:pgSz[^>]*>/.exec(xml)?.[0] || '';
}

test('the rendered .docx is A4', async () => {
    const out = await renderDocument({ content: '# Hallo\n\ntekst', title: 'Brief', format: 'docx' });
    const tag = await pgSz(out.buffer);
    assert.match(tag, /w:w="11906"/);
    assert.match(tag, /w:h="16838"/);
});

test('the .docx of the office writer is A4', async () => {
    const out = await buildDocument({ content: '# Hallo\n\ntekst', title: 'Brief', format: 'docx' });
    const tag = await pgSz(out.buffer || out);
    assert.match(tag, /w:w="11906"/);
    assert.match(tag, /w:h="16838"/);
});
