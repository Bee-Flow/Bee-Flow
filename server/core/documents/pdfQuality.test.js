/**
 * The numbers of a made PDF and the comparison of a remake with the version the person has.
 *
 * Run: cd server && node --test core/documents/pdfQuality.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { headerShown, qualityFrom, regressionOf } = require('./pdfQuality.mts');
const { versionFileOf } = require('./chatFiles.mts');

const q = (over = {}) => ({ pages: 2, measured: true, cut: 0, overlaps: 1, header: 'all', lost: 0, pictures: 1, doubled: 0, ...over });

test('worse: more cut-off or crossing content, a header gone from a page, more of the original lost', () => {
    assert.deepStrictEqual(regressionOf(q(), q({ cut: 2 })), { worse: true, facts: ['cut-off content 0 → 2'] });
    assert.deepStrictEqual(regressionOf(q(), q({ overlaps: 2 })), { worse: true, facts: ['overlapping text 1 → 2'] });
    assert.deepStrictEqual(regressionOf(q(), q({ header: 'none' })), { worse: true, facts: ['page header on every page → on no page'] });
    assert.deepStrictEqual(regressionOf(q(), q({ lost: 3 })), { worse: true, facts: ['facts of the original missing or changed 0 → 3'] });
});

test('worse: the letterhead shown twice on a page where the version before showed it once (a card from before the count reads 0)', () => {
    assert.deepStrictEqual(regressionOf(q(), q({ doubled: 1 })), { worse: true, facts: ['pages that show the letterhead twice 0 → 1'] });
    const stored = qualityFrom({ pages: 2, measured: true, cut: 0, overlaps: 1, header: 'all', lost: 0, pictures: 1 });
    assert.equal(regressionOf(/** @type {any} */ (stored), q({ doubled: 1 })).worse, true);
    assert.deepStrictEqual(regressionOf(q({ doubled: 1 }), q()), { worse: false, facts: ['pages that show the letterhead twice 1 → 0'] });
});

test('not worse: one problem traded for another, fewer pages, a picture gone, a layout that was not measured', () => {
    assert.equal(regressionOf(q(), q({ cut: 1, overlaps: 0 })).worse, false);
    assert.deepStrictEqual(regressionOf(q(), q({ pages: 1, pictures: 0 })), { worse: false, facts: ['pages 2 → 1', 'pictures 1 → 0'] });
    assert.equal(regressionOf(q(), q({ measured: false, cut: 9 })).worse, false);
    assert.equal(regressionOf(q({ lost: null }), q({ lost: 5 })).worse, false);
});

test('the header as one word, and the numbers read back from a stored card', () => {
    assert.deepStrictEqual([headerShown([true, true]), headerShown([true, false]), headerShown([false, null]), headerShown([null])], ['all', 'some', 'none', null]);
    assert.deepStrictEqual(qualityFrom({ pages: 2, measured: true, cut: '3', header: 'odd', lost: 1, pictures: -1 }), { pages: 2, measured: true, cut: 0, overlaps: 0, header: null, lost: 1, pictures: 0, doubled: 0 });
    assert.equal(qualityFrom({ cut: 1 }), null);
    const file = versionFileOf({ name: 'a.pdf', version: 2, storageKey: 'users/u/documents/a.pdf', built: { documentId: 'd', fingerprint: 'f', versionId: 'r' }, quality: q() }, [], 'u');
    assert.deepStrictEqual([file.built, file.quality], [{ documentId: 'd', fingerprint: 'f', versionId: 'r' }, q()]);
});
