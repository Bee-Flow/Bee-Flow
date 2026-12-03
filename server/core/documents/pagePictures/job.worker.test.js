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
const { closeDocumentParsePool } = require('../documentParsePool');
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

test('an unknown job is refused with a plain error', async () => {
    await assert.rejects(runPagePicturesJob('pages.nothing', Buffer.from('x'), {}, { timeoutMs: 30_000 }), PagePicturesError);
});
