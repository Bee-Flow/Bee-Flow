/**
 * core/documents/officeEdit.mts: one operation numbering for Word, Excel and PowerPoint. A call with
 * a metadata operation before the format's own operations still counts every operation from 1 over
 * the whole call, in `i` and in the sentence that names the refused operation; applied operations
 * carry the same numbers, and the result has the same keys for every format.
 *
 * Run: cd server && node --test core/documents/officeEdit.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { applyEdit, renumbered } = require('./officeEdit.mts');
const { runOoxmlJobInProcess, OOXML_HANDLERS } = require('./ooxml/worker.mts');
const F = require('../../testUtils/ooxmlFixtures');
const P = require('../../testUtils/ooxmlPptxFixtures');
const X = require('../../testUtils/ooxmlXlsxFixtures');

const deps = { runJob: (r) => runOoxmlJobInProcess(r), hasHandler: (h) => Object.hasOwn(OOXML_HANDLERS, h) };
const FILES = {
    docx: { bytes: () => F.docxLibraryDocx(), good: { op: 'format_runs', match: 'all', bold: true } },
    xlsx: { bytes: () => X.exceljsWorkbookXlsx(), good: { op: 'set_cells', sheet: 'Sales', cells: { A9: 'x' } } },
    pptx: { bytes: () => P.layoutDeck(), good: { op: 'format_text', slides: 'all', match: { role: 'title' }, bold: true } },
};
const RESULT_KEYS = ['after', 'applied', 'bytes', 'changed', 'format', 'issues', 'notChanged', 'ok', 'warnings'];

for (const [format, f] of Object.entries(FILES)) {
    test(`${format}: a refused operation after a metadata one is named by its place in the whole call`, async () => {
        const ops = [{ op: 'set_properties', title: 'T' }, f.good, { op: 'bogus_op' }];
        const out = await applyEdit({ kind: 'office', format, name: `x.${format}` }, await f.bytes(), ops, [], deps);
        assert.equal(out.ok, false);
        assert.equal(out.errors[0].i, 3);
        assert.ok(out.errors[0].message.startsWith('Operation 3'), out.errors[0].message);
    });

    test(`${format}: applied operations count from 1 over the call, and the result has the shared keys`, async () => {
        const ops = [{ op: 'set_properties', title: 'T' }, f.good];
        const out = await applyEdit({ kind: 'office', format, name: `x.${format}` }, await f.bytes(), ops, [], deps);
        assert.equal(out.ok, true);
        assert.deepEqual(out.applied.map((a) => a.i), [1, 2]);
        assert.deepEqual(Object.keys(out).sort(), RESULT_KEYS);
    });
}

test('renumbered: only a leading "Operation N" followed by a colon or a space', () => {
    assert.equal(renumbered('Operation 2 (format_range): no range.', 2, 4), 'Operation 4 (format_range): no range.');
    assert.equal(renumbered('Operation 2: unknown.', 2, 3), 'Operation 3: unknown.');
    assert.equal(renumbered('Operation 21: x', 2, 3), 'Operation 21: x');
    assert.equal(renumbered('Nothing to do.', 2, 3), 'Nothing to do.');
    assert.equal(renumbered('Operation 2: same.', 2, 2), 'Operation 2: same.');
});

const { PDFDocument, PDFName, PDFString } = require('pdf-lib');

async function taggedPdf(tags) {
    const doc = await PDFDocument.create();
    for (const tag of tags) doc.addPage([300, 400]).node.set(PDFName.of('BfTag'), PDFString.of(tag));
    return Buffer.from(await doc.save({ useObjectStreams: false }));
}
const tagsOf = async (bytes) => (await PDFDocument.load(bytes)).getPages().map((p) => p.node.lookup(PDFName.of('BfTag')).decodeText());
const pdfMeta = require('./pdfMeta.mts');
const pdfDeps = (source) => ({
    ...deps, setPdfProperties: pdfMeta.setPdfProperties, removePdfPersonalInfo: pdfMeta.removePdfPersonalInfo,
    pdfSource: async () => ({ bytes: source, label: 'document "New page"' }),
});
const PDF_FILE = { kind: 'pdf', format: 'pdf', name: 'report.pdf' };

test('pdf: properties and a replaced page in one call make one result, counted over the call', async () => {
    const ops = [{ op: 'set_properties', title: 'Report' }, { op: 'replace_pages', pages: [2], source: { documentId: 'd1' } }];
    const out = await applyEdit(PDF_FILE, await taggedPdf(['p1', 'p2', 'p3']), ops, [], pdfDeps(await taggedPdf(['n1'])));
    assert.equal(out.ok, true, JSON.stringify(out.errors));
    assert.deepEqual(out.applied.map((a) => [a.i, a.op]), [[1, 'set_properties'], [2, 'replace_pages']]);
    assert.deepEqual(await tagsOf(out.bytes), ['p1', 'n1', 'p3']);
    assert.equal((await PDFDocument.load(out.bytes)).getTitle(), 'Report');
    assert.deepEqual(out.pdfPages, { before: [2], after: [2] });
});

test('pdf: page numbers of a later run count from the file before the call', async () => {
    const ops = [{ op: 'delete_pages', pages: [1] }, { op: 'set_properties', title: 'T' }, { op: 'replace_pages', pages: [2], source: { documentId: 'd1' } }];
    const out = await applyEdit(PDF_FILE, await taggedPdf(['p1', 'p2', 'p3']), ops, [], pdfDeps(await taggedPdf(['n1'])));
    assert.deepEqual(await tagsOf(out.bytes), ['p2', 'n1']);
    assert.deepEqual(out.pdfPages, { before: [3], after: [2] });
});

test('pdf: a refused page operation is named by its place in the call, and nothing is returned', async () => {
    const ops = [{ op: 'set_properties', title: 'T' }, { op: 'delete_pages', pages: [9] }];
    const out = await applyEdit(PDF_FILE, await taggedPdf(['p1', 'p2']), ops, [], pdfDeps(await taggedPdf(['n1'])));
    assert.equal(out.ok, false);
    assert.equal(out.errors[0].i, 2);
    assert.match(out.errors[0].message, /^Operation 2 \(delete_pages\): page 9 does not exist/);
});

test('pdf: an operation that is neither a page nor a property operation names what can be done', async () => {
    const out = await applyEdit(PDF_FILE, await taggedPdf(['p1']), [{ op: 'replace_page_region' }], [], pdfDeps(await taggedPdf(['n1'])));
    assert.equal(out.ok, false);
    assert.match(out.errors[0].message, /^Operation 1: .*replace_pages.*set_properties/);
});

test('pdf: a source with no way to read it is refused', async () => {
    const out = await applyEdit(PDF_FILE, await taggedPdf(['p1']), [{ op: 'insert_pages', after: 1, source: { name: 'x.pdf' } }], [], { ...pdfDeps(null), pdfSource: undefined });
    assert.equal(out.ok, false);
    assert.match(out.errors[0].message, /^Operation 1 \(insert_pages\)/);
});
