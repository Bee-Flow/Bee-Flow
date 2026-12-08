// @typecheck
/**
 * Page pictures of a tool round (./roundPictures.mts): with the result of the call that made them, for a model
 * that takes pictures in a tool result; on the latest user message for any other; never a picture of a file the
 * same round stored again. What the Claude adapter sends is checked on its own normalisation.
 *
 * Run: cd server && node --test usecases/ai/directChat/roundPictures.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createPictureTray, trayed, placeRoundPictures } = require('./roundPictures.mts');
const { collapseAfterOfficeEdits } = require('../../../core/documents/chatFilesPrompt.mts');
const ClaudeProvider = require('../../../core/providers/claude');

const png = (n) => ({ type: /** @type {const} */ ('image_url'), image_url: { url: `data:image/png;base64,QUJD${n}`, detail: /** @type {const} */ ('auto') } });
const DECK = { name: 'Deck.pptx', storageKey: 'users/u1/documents/v2_Deck.pptx' };

/** A turn's prompt after one round with an edit and two looks in parallel. */
function round() {
    return [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'Make the deck nicer' },
        { role: 'assistant', content: null, tool_calls: [
            { id: 'call_a', type: 'function', function: { name: 'view_file_pages', arguments: '{"pages":"1"}' } },
            { id: 'call_b', type: 'function', function: { name: 'view_file_pages', arguments: '{"pages":"2-3"}' } },
        ] },
        { role: 'tool', tool_call_id: 'call_a', content: '{"seen":"You are looking at page 1"}' },
        { role: 'tool', tool_call_id: 'call_b', content: '{"seen":"You are looking at pages 2–3"}' },
    ];
}

/** Two parallel calls each showing pictures through their own context. */
function twoLooks() {
    const tray = createPictureTray();
    const shownElsewhere = [];
    const ctx = { onViewImage: (/** @type {any} */ part, /** @type {string} */ label, /** @type {unknown} */ _meta = undefined) => shownElsewhere.push({ part, label }) };
    const a = trayed(ctx, tray, 'call_a');
    const b = trayed(ctx, tray, 'call_b');
    // The second call finishes first: each picture still goes with its own call.
    b.onViewImage?.(png(2), 'Deck.pptx page 2 (version 2)', { file: DECK });
    b.onViewImage?.(png(3), 'Deck.pptx page 3 (version 2)', { file: DECK });
    a.onViewImage?.(png(1), 'Deck.pptx page 1 (version 2)', { file: DECK });
    return { tray, shownElsewhere, ctx };
}

test('a model that takes pictures in a tool result: each picture is in the result of the call that made it, also the second of two parallel calls', () => {
    const messages = round();
    const { tray, shownElsewhere } = twoLooks();
    assert.strictEqual(placeRoundPictures(messages, tray, { inResult: true, results: [] }), 3);
    assert.strictEqual(shownElsewhere.length, 0);
    assert.strictEqual(messages[1].content, 'Make the deck nicer', 'the person\'s message carries no picture');
    const a = /** @type {any[]} */ (messages[3].content);
    const b = /** @type {any[]} */ (messages[4].content);
    assert.deepStrictEqual(a.map((p) => p.type), ['text', 'text', 'image_url']);
    assert.strictEqual(a[0].text, '{"seen":"You are looking at page 1"}');
    assert.strictEqual(a[1].text, '[view_file_pages: Deck.pptx page 1 (version 2)]');
    assert.deepStrictEqual(b.filter((p) => p.type === 'image_url').map((p) => p.image_url.url), [png(2).image_url.url, png(3).image_url.url]);
    assert.strictEqual(tray.items.length, 0, 'the tray is emptied');
});

test('what the Claude adapter sends: the pictures inside the tool_result of their call', () => {
    const messages = round();
    const { tray } = twoLooks();
    placeRoundPictures(messages, tray, { inResult: true, results: [] });
    const sent = new ClaudeProvider().normalizeMessages(messages);
    const results = sent.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === 'tool_result');
    assert.deepStrictEqual(results.map((r) => [r.tool_use_id, r.content.filter((/** @type {any} */ c) => c.type === 'image').length]), [['call_a', 1], ['call_b', 2]]);
    assert.strictEqual(results[1].content[2].source.type, 'base64');
    const user = sent.find((m) => m.role === 'user' && !(Array.isArray(m.content) && m.content.some((/** @type {any} */ c) => c.type === 'tool_result')));
    // Only its text (the adapter may put it in one block with a cache breakpoint): no picture on it.
    const parts = Array.isArray(user.content) ? user.content : [{ type: 'text', text: user.content }];
    assert.deepStrictEqual(parts.map((/** @type {any} */ c) => [c.type, c.text]), [['text', 'Make the deck nicer']]);
});

test('any other model: the pictures go on the latest user message, each after its label', () => {
    const messages = round();
    const { tray } = twoLooks();
    placeRoundPictures(messages, tray, { inResult: false, results: [] });
    const content = /** @type {any[]} */ (messages[1].content);
    assert.deepStrictEqual(content.filter((p) => p.type === 'text').map((p) => p.text), [
        'Make the deck nicer', '[view_file_pages: Deck.pptx page 2 (version 2)]', '[view_file_pages: Deck.pptx page 3 (version 2)]', '[view_file_pages: Deck.pptx page 1 (version 2)]',
    ]);
    assert.strictEqual(messages[3].content, '{"seen":"You are looking at page 1"}');
});

test('a picture of a file the same round stored again is dropped, and its result says so', () => {
    const messages = round();
    const { tray } = twoLooks();
    const edit = { _toolName: 'office_edit', _toolResult: { file: { officeOf: { name: 'Deck.pptx', storageKey: 'users/u1/documents/v3_Deck.pptx' } } } };
    assert.strictEqual(placeRoundPictures(messages, tray, { inResult: true, results: [edit] }), 0);
    assert.match(String(messages[3].content), /^\{"seen":"You are looking at page 1"\}\n\[The pictures of Deck\.pptx from this call are gone: the file was stored again in the same round\./);
    // The same bytes the round stored (the look ran after the edit) stay.
    const again = round();
    const kept = twoLooks();
    const same = { _toolName: 'office_edit', _toolResult: { file: { officeOf: { name: 'Deck.pptx', storageKey: DECK.storageKey } } } };
    assert.strictEqual(placeRoundPictures(again, kept.tray, { inResult: true, results: [same] }), 3);
});

test('a later round that stores the file again collapses the pictures in the tool results; other pictures go the context\'s own way', () => {
    const messages = round();
    const { tray, ctx, shownElsewhere } = twoLooks();
    placeRoundPictures(messages, tray, { inResult: true, results: [] });
    const made = { _toolName: 'document_download', _toolResult: { file: { officeOf: { name: 'deck.pptx', storageKey: 'k' } } } };
    assert.strictEqual(collapseAfterOfficeEdits(messages, [made]), 3);
    const b = /** @type {any[]} */ (messages[4].content);
    assert.ok(b.every((p) => p.type === 'text'));
    assert.match(b[1].text, /^\[Earlier: pages of deck\.pptx were shown here/);
    const plain = trayed(ctx, createPictureTray(), 'call_c');
    plain.onViewImage?.(png(9), 'logo.png');
    assert.deepStrictEqual(shownElsewhere.map((s) => s.label), ['logo.png']);
    assert.strictEqual(trayed({ onViewImage: null }, createPictureTray(), 'x').onViewImage, null, 'a model that sees no pictures gets none');
});
