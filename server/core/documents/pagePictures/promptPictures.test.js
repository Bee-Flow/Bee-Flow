// @typecheck
/**
 * After an edit, the page pictures of the version before collapse to one line (./promptPictures.mts).
 *
 * Run: cd server && node --test core/documents/pagePictures/promptPictures.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { collapseEarlierPagePictures } = require('./promptPictures.mts');
const { collapseAfterOfficeEdits } = require('../chatFilesPrompt.mts');

const picture = { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA', detail: 'auto' } };

test('the pictures of that file go, other pictures and text stay, the stored row is not touched', () => {
    const stored = { role: 'user', content: [{ type: 'text', text: 'Make it nicer' }, { type: 'text', text: '[view_image: Deck.pdf page 2]' }, picture, { type: 'text', text: '[view_image: Other.pdf page 1]' }, picture] };
    const messages = [stored];
    assert.strictEqual(collapseEarlierPagePictures(messages, 'deck.pdf'), 1);
    const content = /** @type {any[]} */ (/** @type {any} */ (messages[0]).content);
    assert.strictEqual(content.length, 4);
    assert.ok(String(content[1].text).startsWith('[Earlier: pages of deck.pdf'));
    assert.strictEqual(content[3], picture);
    assert.strictEqual(stored.content.length, 5);
});

test('collapseAfterOfficeEdits collapses them too', () => {
    const messages = [{ role: 'user', content: [{ type: 'text', text: '[view_image: Deck.pptx page 1]' }, picture] }];
    const n = collapseAfterOfficeEdits(messages, [{ _toolName: 'office_edit', _toolResult: { file: { officeOf: { name: 'Deck.pptx' } } } }]);
    assert.strictEqual(n, 1);
});
