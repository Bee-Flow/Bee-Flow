// @typecheck
/**
 * The tokens a page's kept text holds (./expectedTokens.mts).
 *
 * Run: cd server && node --test core/documents/pagePictures/expectedTokens.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { tokensIn, expectedTokensFor } = require('./expectedTokens.mts');

test('tokens are found by a plain scan, other brackets are not tokens', () => {
    assert.deepStrictEqual(tokensIn('Dear [person_1], your IBAN [iban_2] and [person_1]. See [note] and [Page 3] and [a_b].'), ['[person_1]', '[iban_2]']);
});

test('per page from the kept text, only when its pages match the PDF', async () => {
    const text = 'Quote.pdf\n---\n[Page 1]\nFor [person_1]\n[Page 2]\nTerms\n---';
    const byPage = await expectedTokensFor({ text }, 2, async () => null);
    assert.ok(byPage);
    assert.deepStrictEqual(byPage && byPage(1), ['[person_1]']);
    assert.deepStrictEqual(byPage && byPage(2), []);
    assert.strictEqual(await expectedTokensFor({ text }, 3, async () => null), null, 'page counts differ');
    assert.strictEqual(await expectedTokensFor({ text: 'no marks at all' }, 1, async () => null), null);
    const loaded = await expectedTokensFor({ extractionKey: 'k' }, 2, async () => text);
    assert.deepStrictEqual(loaded && loaded(1), ['[person_1]']);
});
