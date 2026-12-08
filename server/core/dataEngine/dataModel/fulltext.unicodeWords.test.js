/**
 * The words of a `search` value in scripts without letter case (CJK, Arabic,
 * Hebrew, Thai, Devanagari): they are words, never separators, so a search for
 * them is never "no filter" (which would match every row). Combining marks
 * stay inside their word.
 *
 * Run: cd server && node --test core/dataEngine/dataModel/fulltext.unicodeWords.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const ft = require('./fulltext.mts');

test('letters of scripts without case are words', () => {
    assert.deepEqual(ft.searchTerms('東京'), ['東京']);
    assert.deepEqual(ft.searchTerms('محمد'), ['محمد']);
    assert.deepEqual(ft.searchTerms('שלום'), ['שלום']);
    assert.deepEqual(ft.searchTerms('สวัสดี'), ['สวัสดี']);
    assert.deepEqual(ft.searchTerms('नमस्ते'), ['नमस्ते']);
    assert.deepEqual(ft.searchTerms('東京 Tower'), ['東京', 'tower']);
});

test('digits of other scripts count, punctuation and spaces of other scripts separate', () => {
    assert.deepEqual(ft.searchTerms('٣٤٥'), ['٣٤٥']);
    assert.deepEqual(ft.searchTerms('東京、大阪。'), ['東京', '大阪']);
    assert.deepEqual(ft.searchTerms('a　b'), ['a', 'b']);
    assert.deepEqual(ft.searchTerms('« x » — y'), ['x', 'y']);
});

test('a word never carries a quote or an operator into the query', () => {
    for (const t of ft.searchTerms(`東京" OR '1':* & محمد`)) {
        assert.ok(!/["'*:&|!()]/.test(t), t);
    }
});
