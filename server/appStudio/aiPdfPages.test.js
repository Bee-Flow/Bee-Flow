'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const { onlyStoredPdf, planPdf, readPdfWindow } = require('./aiPdfPages.mts');
const { newReport } = require('./aiDocumentRead.mts');
const { recordDocument, receiptFor, sourceOutput } = require('./aiSourceReport.mts');
const file = { fileId: 'test-document' };
const options = { vision: true, mode: 'auto', maxChars: 60000, maxBytes: 16 * 1024 * 1024 };

async function fixture(count, scan = -1) {
    const pdf = await PDFDocument.create();
    for (let n = 1; n <= count; n++) {
        const page = pdf.addPage([340, 450]);
        if (n === scan) page.drawRectangle({ x: 10, y: 30, width: 40, height: 50 });
        else page.drawText(('MARKER-' + n + '-END product data\n').repeat(8), { x: 10, y: 400, size: 10 });
    }
    return { type: 'application/pdf', content: Buffer.from(await pdf.save()).toString('base64') };
}

async function read(att, range, opts = options) {
    const report = newReport(false, true);
    const blocks = await readPdfWindow(file, att, range, report, opts);
    const { sourceReport } = sourceOutput(report.read ? {} : null, report);
    return { blocks, receipt: sourceReport.documents[0], partial: sourceReport.partial };
}

for (const n of [25, 50, 100]) test(n + ' pages: resume without missing or repeated pages, preserve original numbering', async () => {
    const att = await fixture(n, 21);
    const plan = await planPdf(file, att, 10);
    const numbers = [];
    for (const range of plan.pageBatches) {
        const { receipt, blocks, partial } = await read(att, range);
        assert.equal(partial, false);
        assert.equal(receipt.totalPages, n);
        assert.equal(receipt.fingerprint, plan.fingerprint);
        assert.equal(receipt.nextPage, range.end < n ? range.end + 1 : null);
        assert.equal(blocks.filter(b => b.type === 'image_url').length, range.start === 21 ? 1 : 0);
        assert.equal(blocks.some(b => b.type === 'document'), false);
        if (range.start > 1) assert.doesNotMatch(JSON.stringify(blocks), /MARKER-1-END/);
        numbers.push(...receipt.pageNumbers);
    }
    assert.deepEqual(numbers, Array.from({ length: n }, (_, i) => i + 1));
});
test('unreadable pages and limits stop at the exact page to retry', async () => {
    const att = await fixture(5, 3);
    const { receipt, partial } = await read(att, { start: 1, end: 5 }, { ...options, vision: false });
    assert.deepEqual(receipt.pageNumbers, [1, 2]);
    assert.equal(partial, true);
    assert.equal(receipt.nextPage, 3);
    assert.deepEqual(receipt.reasons, ['vision_required']);
    const retry = await read(att, { start: 3, end: 5 });
    assert.deepEqual(retry.receipt.pageNumbers, [3, 4, 5]);
    assert.equal((await read(att, { start: 3, end: 3 }, { ...options, maxBytes: 1 })).receipt.status, 'unreadable');
    assert.equal((await read(att, { start: 1, end: 2 }, { ...options, maxChars: 1, mode: 'text' })).receipt.nextPage, 1);
});
test('auto stops at the last complete text page even with a vision model', async () => {
    const att = await fixture(4);
    const { receipt, blocks, partial } = await read(att, { start: 1, end: 4 }, { ...options, maxChars: 240 });
    assert.equal(partial, true);
    assert.deepEqual(receipt.pageNumbers, [1]);
    assert.deepEqual(receipt.reasons, ['text_limit']);
    assert.equal(receipt.nextPage, 2);
    assert.equal(blocks.length, 1);
    assert.deepEqual((await read(att, { start: receipt.nextPage, end: 4 })).receipt.pageNumbers, [2, 3, 4]);
});
test('invalid ranges, changed documents and pending attachments fail closed', async () => {
    const att = await fixture(22);
    for (const files of [[], [file, file], [{ kind: 'mailbox_attachment', attachmentId: 'a' }]]) assert.throws(() => onlyStoredPdf(files));
    for (const range of [null, { start: 0, end: 1 }, { start: 1, end: 21 }, { start: 3, end: 2 }, { start: 22, end: 23 }, { start: 1, end: 2, fingerprint: 'changed' }]) {
        await assert.rejects(read(att, range), { code: 'invalid_pdf_selection' });
    }
    await assert.rejects(planPdf(file, att, 21), { code: 'invalid_pdf_selection' });
});
test('a dense text layer on other pages cannot hide the gap in a mixed PDF', () => {
    const report = newReport(false, true);
    const receipt = receiptFor(report, file);
    recordDocument(receipt, { kind: 'text', text: 'one\n\ntwo', meta: { numPages: 3, totalChars: 8, pageCharCounts: [3, 0, 3] } },
        { chars: 8, nativeBytes: 0, nativeOmitted: false, images: 0 });
    assert.equal(receipt.status, 'partial');
    assert.deepEqual(receipt.reasons, ['missing_text_pages']);
    assert.equal(sourceOutput({}, report).sourceReport.partial, true);
});
