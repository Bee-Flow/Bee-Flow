// @typecheck
/**
 * Page pictures are drawn in a document parse worker (./job.mts through ../documentParsePool.js):
 * the canvas library and pdf.js work on a worker thread, and an unknown job is refused there.
 *
 * Run: cd server && node --test core/documents/pagePictures/job.worker.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { runPagePicturesJob, PagePicturesError } = require('./job.mts');
const { closeDocumentParsePool, parseInWorker } = require('../documentParsePool');
const { quotePdf } = require('../../../testUtils/pagePictureFixtures.mts');

test.after(() => closeDocumentParsePool());

test('a page is read and drawn with its covers on a worker thread', async () => {
    const { bytes } = await quotePdf();
    const analysed = /** @type {any} */ (await runPagePicturesJob('pages.analyse', bytes, { pages: [1] }, { timeoutMs: 30_000 }));
    assert.strictEqual(analysed.totalPages, 2);
    assert.ok(analysed.pages[0].items.some((/** @type {any} */ i) => i.s === 'Jan Jansen'));
    const drawn = /** @type {any[]} */ (await runPagePicturesJob('pages.render', bytes, {
        pages: [{ page: 1, longEdge: 512, boxes: [{ box: [0.1, 0.1, 0.3, 0.15], label: '[person_1]', kind: 'value' }] }], maxPixels: 4_000_000, regionMaxScale: 6,
    }, { timeoutMs: 30_000 }));
    assert.strictEqual(drawn.length, 1);
    const png = Buffer.from(drawn[0].png);
    assert.strictEqual(png.subarray(1, 4).toString('latin1'), 'PNG');
    assert.strictEqual(Math.max(drawn[0].widthPx, drawn[0].heightPx), 512);
});

test('a worker that read a PDF\'s text first still draws its pages (two pdf.js versions in one thread)', async () => {
    const { bytes } = await quotePdf();
    const before = process.env.DOCUMENT_PARSE_WORKERS;
    process.env.DOCUMENT_PARSE_WORKERS = '1';
    await closeDocumentParsePool();
    try {
        // pdf-parse brings a pdf.js of its own; its fake worker sat on the thread first and the page job refused it.
        assert.match(await parseInWorker({ buffer: bytes, mimeType: 'application/pdf', filename: 'quote.pdf', options: {} }), /Jan Jansen/);
        const analysed = /** @type {any} */ (await runPagePicturesJob('pages.analyse', bytes, { pages: [1] }, { timeoutMs: 30_000 }));
        assert.strictEqual(analysed.totalPages, 2);
        // Its canvas classes (Path2D) sat on the thread too, and a page with a clip path failed to draw.
        const drawn = /** @type {any[]} */ (await runPagePicturesJob('pages.render', bytes, {
            pages: [{ page: 1, longEdge: 512, boxes: [] }], maxPixels: 4_000_000, regionMaxScale: 6,
        }, { timeoutMs: 30_000 }));
        assert.strictEqual(Buffer.from(drawn[0].png).subarray(1, 4).toString('latin1'), 'PNG');
        assert.match(await parseInWorker({ buffer: bytes, mimeType: 'application/pdf', filename: 'quote.pdf', options: {} }), /Jan Jansen/, 'and the text reader still reads after it');
    } finally {
        if (before === undefined) delete process.env.DOCUMENT_PARSE_WORKERS; else process.env.DOCUMENT_PARSE_WORKERS = before;
        await closeDocumentParsePool();
    }
});

test('a job that fails says why in one log line, without the file', async (t) => {
    const warned = t.mock.method(console, 'warn', () => {});
    const failing = async () => ({ ok: false, error: "Failed to execute 'clip' on 'CanvasRenderingContext2D'" });
    await assert.rejects(runPagePicturesJob('pages.render', Buffer.from('%PDF-1.7 Brief aan Jan'), {}, { timeoutMs: 1000, runJobInWorker: failing }), PagePicturesError);
    const lines = warned.mock.calls.map((c) => c.arguments.map(String).join(' '));
    assert.strictEqual(lines.length, 1);
    assert.match(lines[0], /pages\.render/);
    assert.match(lines[0], /Failed to execute 'clip'/);
    assert.doesNotMatch(lines[0], /Brief aan Jan/);
    const timedOut = async () => { throw Object.assign(new Error('deadline'), { kind: 'timeout' }); };
    await assert.rejects(runPagePicturesJob('pages.analyse', Buffer.from('x'), {}, { timeoutMs: 1000, runJobInWorker: timedOut }), PagePicturesError);
    assert.strictEqual(warned.mock.calls.length, 2);
    assert.match(warned.mock.calls[1].arguments.map(String).join(' '), /pages\.analyse.*timeout/);
});

test('an unknown job is refused with a plain error', async () => {
    await assert.rejects(runPagePicturesJob('pages.nothing', Buffer.from('x'), {}, { timeoutMs: 30_000 }), PagePicturesError);
});
