/**
 * integrations/officePdfSources.mts: where a PDF page operation's pages come from, with the caller's access.
 *
 * Run: cd server && node --test integrations/officePdfSources.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pdfSourceLoader, withPageSize } = require('./officePdfSources.mts');

const SIZE = { width: 595.28, height: 841.89 };
const storage = (files) => ({
    isAvailable: () => true,
    streamFile: async (key) => ({ stream: require('node:stream').Readable.from([files[key]]), contentLength: files[key].length }),
    uploadFile: async () => undefined, uploadSealedFile: async () => undefined, buildKey: () => '', buildProxyUrl: (k) => k,
});

function loader(deps, o = {}) {
    return pdfSourceLoader({ userId: 'u1', files: o.files || [], scope: new Set(o.scope || ['d1', 'f1']), orgId: null, storage: storage(o.bytes || {}), maxFileBytes: o.max ?? 0 }, {
        getDocument: async () => null, render: async () => ({ bytes: Buffer.from('%PDF'), warnings: [] }), libraryFile: async () => null, ...deps,
    });
}

test('withPageSize: the paper of a designed document is set by a last @page rule; a page or a deck is left alone', () => {
    const doc = withPageSize({ id: 'd', docType: 'invoice', css: '@page { size: A4; margin: 18mm; }' }, SIZE);
    assert.ok(doc.css.startsWith('@page { size: A4; margin: 18mm; }'));
    assert.ok(doc.css.trim().endsWith('@page { size: 595.28pt 841.89pt; }'));
    const designed = withPageSize({ id: 'd', docType: 'report', css: 'h1 {}', settings: { design: { pageSize: 'Letter' }, keep: 1 } }, SIZE);
    assert.ok(designed.css.indexOf('size:Letter') < designed.css.indexOf('595.28pt'), 'the design sheet comes before the size rule');
    assert.deepEqual(designed.settings, { design: undefined, keep: 1 });
    const page = { id: 'p', docType: 'page', css: null };
    assert.equal(withPageSize(page, SIZE), page);
});

test('a designed document is rendered at the size asked for, and named by its name', async () => {
    let asked = null;
    const load = loader({ getDocument: async (id) => ({ id, name: 'Costs', docType: 'report' }), render: async (_d, _o, size) => { asked = size; return { bytes: Buffer.from('%PDF-1.7'), warnings: ['A table is wider than the page.'] }; } });
    const out = await load({ documentId: 'd1' }, SIZE, 1);
    assert.deepEqual(asked, SIZE);
    assert.equal(out.label, 'document "Costs"');
    assert.deepEqual(out.warnings, ['A table is wider than the page.']);
});

test('a document outside the scope, a missing one and a spreadsheet are refused with a sentence', async () => {
    const load = loader({ getDocument: async (id) => (id === 's1' ? { id, docType: 'spreadsheet' } : null) }, { scope: ['d1', 's1'] });
    await assert.rejects(load({ documentId: 'd9' }, SIZE, 1), (e) => e.name === 'PdfSourceError' && /not one this chat may use/.test(e.message));
    await assert.rejects(load({ documentId: 'd1' }, SIZE, 1), /not one this chat may use/);
    await assert.rejects(load({ documentId: 's1' }, SIZE, 1), /spreadsheet/);
    await assert.rejects(load({}, SIZE, 1), /neither a documentId nor/);
});

test('a failed render and a render over the byte cap are refused', async () => {
    const doc = { getDocument: async (id) => ({ id, name: 'Costs', docType: 'report' }) };
    await assert.rejects(loader({ ...doc, render: async () => { throw new Error('renderer down'); } })({ documentId: 'd1' }, SIZE, 1), /could not be made into pages: renderer down/);
    await assert.rejects(loader({ ...doc, render: async () => ({ bytes: Buffer.alloc(20), warnings: [] }) }, { max: 10 })({ documentId: 'd1' }, SIZE, 1), /too large/);
});

test('a library PDF file gives its newest version, or the one asked for; another format is refused', async () => {
    const versions = [{ version: 1, format: 'pdf', storageKey: 'users/u1/a.pdf' }, { version: 2, format: 'pdf', storageKey: 'users/u1/b.pdf' }];
    const deps = { getDocument: async (id) => ({ id, name: 'Scan', docType: 'file' }), libraryFile: async () => ({ versions }) };
    const bytes = { 'users/u1/a.pdf': Buffer.from('one'), 'users/u1/b.pdf': Buffer.from('two') };
    assert.equal(String((await loader(deps, { bytes })({ documentId: 'f1' }, SIZE, 1)).bytes), 'two');
    assert.equal(String((await loader(deps, { bytes })({ documentId: 'f1', version: 1 }, SIZE, 1)).bytes), 'one');
    await assert.rejects(loader(deps, { bytes })({ documentId: 'f1', version: 5 }, SIZE, 1), /no version 5/);
    const word = { ...deps, libraryFile: async () => ({ versions: [{ version: 1, format: 'docx', storageKey: 'users/u1/a.docx' }] }) };
    await assert.rejects(loader(word, { bytes })({ documentId: 'f1' }, SIZE, 1), /not a PDF/);
});
