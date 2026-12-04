/**
 * core/documents/pdfPages.mts: office_edit's page operations on a PDF, on small PDFs made here with pdf-lib. Every
 * page carries a tag (/BfTag) so the order can be read back without a text extractor.
 *
 * Run: cd server && node --test core/documents/pdfPages.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument, PDFName, PDFString, PDFArray, PDFDict, degrees } = require('pdf-lib');
const { applyPdfPageOps, pdfPageLimits, PDF_PAGE_OPERATIONS } = require('./pdfPages.mts');

const A4 = [595.28, 841.89];

/** A PDF with one tagged page per entry: [tag, size?]. */
async function pdfOf(pages, { title, outline = false } = {}) {
    const doc = await PDFDocument.create();
    for (const [tag, size] of pages) {
        const page = doc.addPage(size || A4);
        page.node.set(PDFName.of('BfTag'), PDFString.of(tag));
        page.drawText(tag, { x: 40, y: 40, size: 12 });
    }
    if (title) doc.setTitle(title);
    if (outline) addOutline(doc, doc.getPages()[1].ref);
    return Buffer.from(await doc.save({ useObjectStreams: false }));
}

/** One bookmark that opens the given page. */
function addOutline(doc, pageRef) {
    const ctx = doc.context;
    const outlinesRef = ctx.nextRef();
    const itemRef = ctx.register(ctx.obj({ Title: PDFString.of('Chapter'), Parent: outlinesRef, Dest: [pageRef, 'Fit'] }));
    ctx.assign(outlinesRef, ctx.obj({ Type: 'Outlines', First: itemRef, Last: itemRef, Count: 1 }));
    doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
}

async function tagsOf(bytes) {
    const doc = await PDFDocument.load(bytes);
    return doc.getPages().map((p) => p.node.lookup(PDFName.of('BfTag')).decodeText());
}

const sourceOf = (bytes) => async () => ({ bytes, label: 'the source' });
const run = (bytes, ops, load = async () => { throw new Error('no source'); }, limits = pdfPageLimits()) => applyPdfPageOps(bytes, ops.map((op, k) => ({ i: k + 1, op })), load, limits);

test('the page operations are known by name', () => {
    assert.deepEqual([...PDF_PAGE_OPERATIONS].sort(), ['delete_pages', 'insert_pages', 'move_pages', 'replace_pages', 'rotate_pages']);
});

test('replace_pages: page 2 is replaced, the rest stays, the new page takes the size of the page it replaces', async () => {
    const original = await pdfOf([['p1'], ['p2'], ['p3']], { title: 'Kept title' });
    const source = await pdfOf([['s1', [400, 400]]]);
    const out = await run(original, [{ op: 'replace_pages', pages: [2], source: { documentId: 'd1' } }], sourceOf(source));
    assert.deepEqual(await tagsOf(out.bytes), ['p1', 's1', 'p3']);
    const doc = await PDFDocument.load(out.bytes);
    const box = doc.getPages()[1].getMediaBox();
    assert.ok(Math.abs(box.width - A4[0]) < 0.01 && Math.abs(box.height - A4[1]) < 0.01, JSON.stringify(box));
    assert.equal(doc.getTitle(), 'Kept title');
    assert.deepEqual(out.replaced, { before: [2], after: [2] });
    assert.equal(out.applied[0].i, 1);
    assert.match(out.applied[0].summary, /page 2/);
});

test('replace_pages: the source is asked for at the size of the page it replaces', async () => {
    const original = await pdfOf([['p1'], ['p2', [612, 792]]]);
    let asked = null;
    const load = async (source, size) => { asked = { source, size }; return { bytes: await pdfOf([['s1', [612, 792]]]), label: 'x' }; };
    await run(original, [{ op: 'replace_pages', pages: ['2'], source: { documentId: 'd1' } }], load);
    assert.deepEqual(asked.source, { documentId: 'd1' });
    assert.deepEqual(asked.size, { width: 612, height: 792 });
});

test('replace_pages with fit "source" keeps the size of the source page', async () => {
    const original = await pdfOf([['p1'], ['p2']]);
    const source = await pdfOf([['s1', [400, 300]]]);
    const out = await run(original, [{ op: 'replace_pages', pages: [2], source: { name: 'x.pdf' }, fit: 'source' }], sourceOf(source));
    const box = (await PDFDocument.load(out.bytes)).getPages()[1].getMediaBox();
    assert.deepEqual([Math.round(box.width), Math.round(box.height)], [400, 300]);
});

test('replace_pages: one page replaced by two source pages; later pages move on', async () => {
    const original = await pdfOf([['p1'], ['p2'], ['p3']]);
    const source = await pdfOf([['s1'], ['s2'], ['s3']]);
    const out = await run(original, [{ op: 'replace_pages', pages: [2], source: { documentId: 'd', pages: ['1-2'] } }], sourceOf(source));
    assert.deepEqual(await tagsOf(out.bytes), ['p1', 's1', 's2', 'p3']);
    assert.deepEqual(out.replaced, { before: [2], after: [2, 3] });
});

test('replace_pages: a run of pages replaced by one page', async () => {
    const original = await pdfOf([['p1'], ['p2'], ['p3'], ['p4']]);
    const out = await run(original, [{ op: 'replace_pages', pages: ['2-3'], source: { documentId: 'd' } }], sourceOf(await pdfOf([['s1']])));
    assert.deepEqual(await tagsOf(out.bytes), ['p1', 's1', 'p4']);
});

test('replace_pages: pages that are not one run need as many source pages', async () => {
    const original = await pdfOf([['p1'], ['p2'], ['p3']]);
    const two = await run(original, [{ op: 'replace_pages', pages: [1, 3], source: { documentId: 'd' } }], sourceOf(await pdfOf([['s1'], ['s2']])));
    assert.deepEqual(await tagsOf(two.bytes), ['s1', 'p2', 's2']);
    await assert.rejects(run(original, [{ op: 'replace_pages', pages: [1, 3], source: { documentId: 'd' } }], sourceOf(await pdfOf([['s1']]))),
        (err) => err.name === 'PdfMetaError' && err.i === 1 && /^Operation 1 \(replace_pages\)/.test(err.message));
});

test('replace_pages: a bookmark to the replaced page opens the new page', async () => {
    const original = await pdfOf([['p1'], ['p2'], ['p3']], { outline: true });
    const out = await run(original, [{ op: 'replace_pages', pages: [2], source: { documentId: 'd' } }], sourceOf(await pdfOf([['s1']])));
    const doc = await PDFDocument.load(out.bytes);
    const outlines = doc.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    const dest = outlines.lookup(PDFName.of('First'), PDFDict).lookup(PDFName.of('Dest'), PDFArray);
    assert.equal(dest.get(0).toString(), doc.getPages()[1].ref.toString());
});

test('replace_pages: the old page is gone from the file, not only from the page list', async () => {
    const original = await pdfOf([['p1'], ['old-page-marker'], ['p3']]);
    const out = await run(original, [{ op: 'replace_pages', pages: [2], source: { documentId: 'd' } }], sourceOf(await pdfOf([['s1']])));
    assert.ok(!out.bytes.includes('old-page-marker'));
});

test('replace_pages: links and form fields of a replaced page are named in the warnings', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(A4);
    const page = doc.addPage(A4);
    const form = doc.getForm();
    form.createTextField('name').addToPage(page, { x: 50, y: 50 });
    const link = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10] }));
    page.node.addAnnot(link);
    const original = Buffer.from(await doc.save({ useObjectStreams: false }));
    const out = await run(original, [{ op: 'replace_pages', pages: [2], source: { documentId: 'd' } }], sourceOf(await pdfOf([['s1']])));
    const text = out.warnings.join(' ');
    assert.match(text, /1 link/);
    assert.match(text, /1 form field/);
    assert.equal((await PDFDocument.load(out.bytes)).getForm().getFields().length, 0);
});

test('insert_pages: after 0 puts the pages at the front', async () => {
    const original = await pdfOf([['p1'], ['p2']]);
    const out = await run(original, [{ op: 'insert_pages', after: 0, source: { name: 'a.pdf' } }], sourceOf(await pdfOf([['s1']])));
    assert.deepEqual(await tagsOf(out.bytes), ['s1', 'p1', 'p2']);
    assert.deepEqual(out.replaced, { before: [], after: [] });
});

test('delete_pages, move_pages and rotate_pages in one call, in order, saved once', async () => {
    const original = await pdfOf([['p1'], ['p2'], ['p3'], ['p4']]);
    const out = await run(original, [
        { op: 'delete_pages', pages: [2] },
        { op: 'move_pages', pages: [3], after: 0 },
        { op: 'rotate_pages', pages: [1], degrees: 90 },
    ]);
    assert.deepEqual(await tagsOf(out.bytes), ['p4', 'p1', 'p3']);
    assert.equal((await PDFDocument.load(out.bytes)).getPages()[0].getRotation().angle, 90);
    assert.deepEqual(out.applied.map((a) => a.i), [1, 2, 3]);
});

test('delete_pages: every page is refused', async () => {
    const original = await pdfOf([['p1'], ['p2']]);
    await assert.rejects(run(original, [{ op: 'delete_pages', pages: ['1-2'] }]), /Operation 1 \(delete_pages\).*every page/);
});

test('a page that does not exist is refused with the page count, naming the operation', async () => {
    const original = await pdfOf([['p1'], ['p2']]);
    await assert.rejects(run(original, [{ op: 'rotate_pages', pages: [1], degrees: 90 }, { op: 'delete_pages', pages: [14] }]),
        (err) => err.i === 2 && /^Operation 2 \(delete_pages\): .*14.*2 pages/.test(err.message));
    await assert.rejects(run(original, [{ op: 'rotate_pages', pages: [1], degrees: 45 }]), /Operation 1 \(rotate_pages\).*90/);
    await assert.rejects(run(original, [{ op: 'move_pages', pages: [1], after: 1 }]), /Operation 1 \(move_pages\)/);
    await assert.rejects(run(original, [{ op: 'replace_pages', pages: [1] }]), /Operation 1 \(replace_pages\).*source/);
});

test('a signed PDF and a password-protected PDF are refused', async () => {
    const signed = Buffer.concat([await pdfOf([['p1']]), Buffer.from('\n% /ByteRange [0 1 2 3]\n')]);
    await assert.rejects(run(signed, [{ op: 'delete_pages', pages: [1] }]), /digitally signed/);
    const doc = await PDFDocument.create();
    doc.addPage(A4);
    doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: 'Standard', V: 1 }));
    const encrypted = Buffer.from(await doc.save({ useObjectStreams: false }));
    await assert.rejects(run(encrypted, [{ op: 'rotate_pages', pages: [1], degrees: 90 }]), /password/);
});

test('a password-protected source is refused, naming the operation', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(A4);
    doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: 'Standard', V: 1 }));
    const encrypted = Buffer.from(await doc.save({ useObjectStreams: false }));
    await assert.rejects(run(await pdfOf([['p1']]), [{ op: 'insert_pages', after: 1, source: { name: 'x.pdf' } }], sourceOf(encrypted)),
        /Operation 1 \(insert_pages\): .*password/);
});

test('the caps: pages in the file and pages copied in one call (0 = unlimited)', async () => {
    const original = await pdfOf([['p1'], ['p2'], ['p3']]);
    await assert.rejects(run(original, [{ op: 'rotate_pages', pages: [1], degrees: 90 }], undefined, { maxPages: 2, maxCopiedPages: 0 }), /3 pages.*at most 2/);
    const source = await pdfOf([['s1'], ['s2']]);
    await assert.rejects(run(original, [{ op: 'insert_pages', after: 3, source: { name: 'x.pdf' } }], sourceOf(source), { maxPages: 0, maxCopiedPages: 1 }),
        /Operation 1 \(insert_pages\).*at most 1/);
    const fine = await run(original, [{ op: 'insert_pages', after: 3, source: { name: 'x.pdf' } }], sourceOf(source), { maxPages: 0, maxCopiedPages: 0 });
    assert.deepEqual(await tagsOf(fine.bytes), ['p1', 'p2', 'p3', 's1', 's2']);
});

test('pdfPageLimits reads PDF_EDIT_MAX_PAGES and PDF_EDIT_MAX_COPIED_PAGES', (t) => {
    t.after(() => { delete process.env.PDF_EDIT_MAX_PAGES; delete process.env.PDF_EDIT_MAX_COPIED_PAGES; });
    process.env.PDF_EDIT_MAX_PAGES = '0';
    process.env.PDF_EDIT_MAX_COPIED_PAGES = '7';
    assert.deepEqual(pdfPageLimits(), { maxPages: 0, maxCopiedPages: 7 });
});

test('a rotated page keeps its rotation number when degrees are added', async () => {
    const doc = await PDFDocument.create();
    doc.addPage(A4).setRotation(degrees(270));
    const out = await run(Buffer.from(await doc.save()), [{ op: 'rotate_pages', pages: [1], degrees: 180 }]);
    assert.equal((await PDFDocument.load(out.bytes)).getPages()[0].getRotation().angle, 90);
});

test('a PDF written with object streams opens again after a page is replaced', async () => {
    const doc = await PDFDocument.create();
    for (const tag of ['p1', 'p2', 'p3']) doc.addPage(A4).node.set(PDFName.of('BfTag'), PDFString.of(tag));
    doc.setTitle('Packed');
    const packed = Buffer.from(await doc.save({ useObjectStreams: true }));
    const out = await run(packed, [{ op: 'replace_pages', pages: [3], source: { documentId: 'd' } }], sourceOf(await pdfOf([['s1']])));
    assert.deepEqual(await tagsOf(out.bytes), ['p1', 'p2', 's1']);
    assert.equal((await PDFDocument.load(out.bytes)).getTitle(), 'Packed');
});
