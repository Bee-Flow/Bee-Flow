'use strict';
/**
 * core/documents/pdfMeta.mts: the Info dictionary, XMP and structure facts of a PDF, and the
 * two edits (set properties, remove personal information), refused on signed and encrypted files.
 *
 * Run: cd server && node --test core/documents/pdfMeta.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readPdfMetadata, setPdfProperties, removePdfPersonalInfo, pdfDateToIso, PdfMetaError } = require('./pdfMeta.mts');
const M = require('../../testUtils/mediaFixtures');

test('the Info dictionary, dates and page count of a PDF', async () => {
    const meta = await readPdfMetadata(await M.pdfWithInfo());
    assert.deepEqual(meta.document, {
        title: 'Quarterly plan', subject: 'Planning', keywords: 'plan, budget', creator: 'Example Writer', producer: 'Example PDF',
        pdfVersion: '1.3', creationDate: '2026-01-02T03:04:05Z', modificationDate: '2026-02-03T04:05:06Z',
    });
    assert.deepEqual(meta.people, { author: 'Ada Example' });
    assert.deepEqual([meta.readable, meta.pages, meta.encrypted, meta.signed, meta.signatureFields, meta.hasForm, meta.formFields, meta.xmp.present], [true, 2, false, false, false, false, 0, false]);
});

test('an XMP packet is read field by field', async () => {
    const meta = await readPdfMetadata(await M.pdfWithInfo({ xmp: true }));
    assert.equal(meta.xmp.present, true);
    assert.deepEqual(meta.xmp.fields, { 'dc:title': 'Quarterly plan', 'dc:creator': 'Ada Example', 'xmp:CreatorTool': 'Example Writer', 'pdf:Producer': 'Example PDF' });
});

test('form fields and signature fields are told apart; a signature value makes the file signed', async () => {
    const form = await readPdfMetadata(await M.pdfWithInfo({ form: true }));
    assert.deepEqual([form.hasForm, form.formFields, form.signatureFields, form.signed], [true, 1, false, false]);
    const field = await readPdfMetadata(await M.pdfWithInfo({ signatureField: true }));
    assert.deepEqual([field.signatureFields, field.signed], [true, false]);
    const signed = await readPdfMetadata(await M.pdfWithInfo({ signed: true }));
    assert.deepEqual([signed.signatureFields, signed.signed], [true, true]);
});

test('a password-protected PDF reports that and nothing more', async () => {
    const meta = await readPdfMetadata(await M.pdfWithInfo({ encrypted: true }));
    assert.deepEqual([meta.readable, meta.encrypted, meta.pages, meta.document, meta.people], [false, true, 0, {}, {}]);
});

test('bytes that are no PDF are refused with a plain sentence', async () => {
    await assert.rejects(readPdfMetadata(Buffer.from('not a pdf')), (err) => err instanceof PdfMetaError && err.code === 'unreadable' && err.message === 'This PDF could not be read.');
});

test('PDF dates become ISO 8601 where they can, and stay as written where they cannot', () => {
    assert.equal(pdfDateToIso("D:20260102030405+01'00'"), '2026-01-02T03:04:05+01:00');
    assert.equal(pdfDateToIso('D:20260102030405Z'), '2026-01-02T03:04:05Z');
    assert.equal(pdfDateToIso('D:20260102'), '2026-01-02');
    assert.equal(pdfDateToIso('last Tuesday'), 'last Tuesday');
});

test('set: the named Info entries change, the others and the pages stay', async () => {
    const original = await M.pdfWithInfo();
    const out = await setPdfProperties(original, { title: 'New <title> & more', author: 'Cy Tester', subject: 'Planning' });
    assert.deepEqual(out.changes.map((c) => [c.property, c.before, c.after, c.action]), [['title', 'Quarterly plan', 'New <title> & more', 'changed'], ['author', 'Ada Example', 'Cy Tester', 'changed']]);
    assert.deepEqual(out.unchanged, ['subject']);
    const meta = await readPdfMetadata(out.bytes);
    assert.equal(meta.document.title, 'New <title> & more');
    assert.equal(meta.people.author, 'Cy Tester');
    assert.deepEqual([meta.document.subject, meta.document.keywords, meta.document.creator, meta.pages], ['Planning', 'plan, budget', 'Example Writer', 2]);
});

test('set: nothing to change returns the same bytes; an XMP packet gets a warning', async () => {
    const original = await M.pdfWithInfo();
    const same = await setPdfProperties(original, { title: 'Quarterly plan' });
    assert.equal(same.bytes, original);
    assert.deepEqual(same.summary, ['Nothing needed changing.']);
    const withXmp = await setPdfProperties(await M.pdfWithInfo({ xmp: true }), { title: 'Other' });
    assert.equal(withXmp.warnings.length, 1);
});

test('set: unknown properties, non-text values and privacy placeholders are refused before anything is written', async () => {
    const pdf = await M.pdfWithInfo();
    for (const args of [{ trapped: 'True' }, { title: 5 }, { title: 'for [person_1]' }, null]) {
        await assert.rejects(setPdfProperties(pdf, args), (err) => err instanceof PdfMetaError && err.code === 'invalid_argument');
    }
});

test('remove: author, creator, producer, custom entries and the XMP packet go; title, subject and dates stay', async () => {
    const pdf = await M.pdfWithInfo({ xmp: true });
    const { PDFDocument, PDFName, PDFHexString } = require('pdf-lib');
    const doc = await PDFDocument.load(pdf, { updateMetadata: false });
    doc.context.lookup(doc.context.trailerInfo.Info).set(PDFName.of('Company'), PDFHexString.fromText('Example Holdings'));
    const withCustom = Buffer.from(await doc.save());
    assert.deepEqual((await readPdfMetadata(withCustom)).customInfo, { Company: 'Example Holdings' });
    const out = await removePdfPersonalInfo(withCustom);
    assert.deepEqual(out.removed, ['Removed the author name.', 'Removed the name of the program that made the content.', 'Removed the name of the program that wrote the file.', 'Removed 1 custom Info entry.', 'Removed the XMP metadata packet.']);
    assert.equal(out.left.length, 3);
    const meta = await readPdfMetadata(out.bytes);
    assert.deepEqual(meta.people, {});
    assert.deepEqual(meta.customInfo, {});
    assert.equal(meta.xmp.present, false);
    assert.deepEqual([meta.document.title, meta.document.subject, meta.document.creationDate, meta.document.creator, meta.document.producer], ['Quarterly plan', 'Planning', '2026-01-02T03:04:05Z', undefined, undefined]);
    assert.equal(out.bytes.includes(Buffer.from('xmpmeta')), false, 'the packet itself is gone from the file, not only unlinked');
    assert.equal(out.bytes.includes(Buffer.from('Ada Example')), false);
    assert.equal(meta.pages, 2);
});

test('remove on a file with nothing personal returns the same bytes', async () => {
    const first = await removePdfPersonalInfo(await M.pdfWithInfo());
    const again = await removePdfPersonalInfo(first.bytes);
    assert.deepEqual(again.removed, []);
    assert.equal(again.bytes, first.bytes);
});

test('both edits are refused, in plain words, on a signed and on a password-protected PDF', async () => {
    for (const [options, code, words] of [[{ signed: true }, 'signed', 'digitally signed'], [{ encrypted: true }, 'encrypted', 'password']]) {
        const pdf = await M.pdfWithInfo(options);
        for (const run of [() => setPdfProperties(pdf, { title: 'x' }), () => removePdfPersonalInfo(pdf)]) {
            await assert.rejects(run(), (err) => err instanceof PdfMetaError && err.code === code && err.message.includes(words));
        }
    }
});

test('a PDF that opens without a password but is encrypted (owner password only) is reported as encrypted and refused for edits', async () => {
    const PDFKit = require('pdfkit');
    const bytes = await new Promise((resolve, reject) => {
        const doc = new PDFKit({ ownerPassword: 'owner', info: { Author: 'Ada Example' } });
        const chunks = [];
        doc.on('data', (c) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        doc.text('Hello');
        doc.end();
    });
    const meta = await readPdfMetadata(bytes);
    assert.deepEqual([meta.readable, meta.encrypted, meta.pages], [true, true, 1]);
    await assert.rejects(removePdfPersonalInfo(bytes), { code: 'encrypted' });
});

test('a value that was replaced or removed is gone from the file, not only from the dictionary', async () => {
    const pdf = await M.pdfWithInfo();
    assert.ok(pdf.includes(Buffer.from('Ada Example')), 'the fixture stores the author as an object of its own');
    const set = await setPdfProperties(pdf, { author: 'Cy Tester', title: 'Other' });
    assert.equal(set.bytes.includes(Buffer.from('Ada Example')), false);
    assert.equal(set.bytes.includes(Buffer.from('Quarterly plan')), false);
});
