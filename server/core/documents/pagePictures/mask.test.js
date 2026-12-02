// @typecheck
/**
 * The cover plan of one page (./mask.mts), on pages described as data: when a page cannot be
 * checked at all, what is covered, and which label each cover gets.
 *
 * Run: cd server && node --test core/documents/pagePictures/mask.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { planPage, uncheckableReason, pictureBoxes, PICTURE_MIN_AREA, NOT_SHOWN_TEXT } = require('./mask.mts');

/** @param {Partial<import('./pdfPages.mts').AnalysedPage>} over @returns {import('./pdfPages.mts').AnalysedPage} */
const page = (over = {}) => ({ page: 1, width: 595, height: 842, items: [], pictures: [], pathOps: 0, chars: 200, badChars: 0, ...over });

test('a text layer of mostly replacement or private-use characters cannot be checked', () => {
    assert.strictEqual(uncheckableReason(page({ chars: 100, badChars: 30 })), 'unreadable_text');
    assert.strictEqual(uncheckableReason(page({ chars: 100, badChars: 5 })), null);
});

test('little text while the page is drawn or one big picture is image-like; a light page is not', () => {
    assert.strictEqual(uncheckableReason(page({ chars: 10, pathOps: 40 })), 'image_like');
    assert.strictEqual(uncheckableReason(page({ chars: 0, pictures: [{ box: [0, 0, 1, 1], area: 1, widthPx: 10, heightPx: 10, likely: 'photo', stencil: false }] })), 'image_like');
    assert.strictEqual(uncheckableReason(page({ chars: 10 })), null);
    assert.strictEqual(uncheckableReason(page({ chars: 500, pathOps: 400 })), null);
});

test('pictures above the threshold are covered and labelled; icons are not', () => {
    const covers = pictureBoxes(page({
        pictures: [
            { box: [0.1, 0.1, 0.3, 0.15], area: 0.01, widthPx: 300, heightPx: 100, likely: 'signature', stencil: false },
            { box: [0.9, 0.9, 0.91, 0.91], area: PICTURE_MIN_AREA / 2, widthPx: 8, heightPx: 8, likely: 'unknown', stencil: false },
        ],
    }));
    assert.deepStrictEqual(covers, [{ box: [0.1, 0.1, 0.3, 0.15], label: 'picture 1 · likely signature · 300×100 px', kind: 'picture' }]);
});

test('a detection on the page gets the token its value has, a text without detections asks nothing more', async () => {
    const items = [{ s: 'Dear Ms Smit,', box: /** @type {[number, number, number, number]} */ ([0.1, 0.1, 0.3, 0.12]), eol: true }];
    const plan = await planPage(page({ items, chars: 12 }), {
        tokenMap: { '[person_4]': 'Smit' },
        detect: async (text) => ({ ok: true, entities: [{ start: text.indexOf('Smit'), end: text.indexOf('Smit') + 4, text: 'Smit' }] }),
        tokenise: () => ({}),
    });
    assert.ok(plan.ok);
    assert.deepStrictEqual(plan.ok && plan.boxes.map((b) => b.label), ['[person_4]'], 'one cover per item and label');
    assert.strictEqual(plan.ok && plan.covered, 1);
});

test('every reason has a sentence for the model', () => {
    for (const reason of ['detection_unavailable', 'blocked_by_policy', 'value_unknown', 'value_not_located', 'image_like', 'unreadable_text']) {
        assert.ok(typeof NOT_SHOWN_TEXT[/** @type {keyof typeof NOT_SHOWN_TEXT} */ (reason)] === 'string');
    }
});
