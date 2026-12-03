/**
 * core/documents/pagePictures/trustRow.mts: the trust row of page pictures, and keeping it with the
 * turn's attachment rows so the stored answer (finalizeRows.js resolveTokenisationInfo) carries it
 * after a reload; the tool context's send keeps it on the way to the client.
 *
 * Run: cd server && node --test core/documents/pagePictures/trustRow.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { pagesShownRow, keepPageRows, FILE_PICTURES_EVENT } = require('./trustRow.mts');
const { resolveTokenisationInfo } = require('../../../usecases/ai/directChat/finalizeRows');
const { createToolContextFactory } = require('../../../routes/ai/directChat/toolContext');

const ON = { on: true };

test('a row only with the shield on; it says the pages shown and the values covered', () => {
    assert.equal(pagesShownRow({ on: false }, 'Offer.pdf', { shown: [1], covered: 3, notShown: 0 }), null);
    const row = pagesShownRow(ON, 'Offer.pdf', { shown: [1, 2], covered: 3, notShown: 1 });
    assert.deepEqual(row, { filename: 'Offer.pdf', action: 'pass', reason: 'pages_covered', count: 3, mentions: 3, byCategory: {}, pages: {}, pagesShown: [1, 2], pagesNotShown: 1 });
});

test('kept with the turn attachment rows and stored with the answer; other events are left alone', () => {
    const upload = { filename: 'a.png', action: 'pass', count: 0, reason: 'image_not_checked' };
    const turn = { _turnAttachmentSummaries: [upload] };
    keepPageRows(turn, 'pii_tokenized', { rows: [{ reason: 'pages_covered' }] });
    assert.deepEqual(turn._turnAttachmentSummaries, [upload]);
    const row = pagesShownRow(ON, 'Offer.pdf', { shown: [1], covered: 2, notShown: 0 });
    keepPageRows(turn, FILE_PICTURES_EVENT, { rows: [row] });
    assert.deepEqual(turn._turnAttachmentSummaries, [upload, row]);
    const info = resolveTokenisationInfo({ _assistantTokenisationInfo: null, _turnAttachmentSummaries: turn._turnAttachmentSummaries, _streamUntok: null, convId: null, modelId: 'm', send: () => {} });
    assert.deepEqual(info.attachments, [upload, row]);
    const fresh = { _turnAttachmentSummaries: null };
    keepPageRows(fresh, FILE_PICTURES_EVENT, { rows: [row] });
    assert.deepEqual(fresh._turnAttachmentSummaries, [row]);
});

test('the send of the tool context passes the event on and keeps the page rows with the turn', () => {
    const sent = [];
    const turn = { _turnAttachmentSummaries: null, send: (event, data) => sent.push([event, data]), persistedAttachments: [], directChatTools: [] };
    const ctx = createToolContextFactory(turn)({ userAuth: null, streamed: true });
    const row = pagesShownRow(ON, 'Offer.pdf', { shown: [1], covered: 2, notShown: 0 });
    ctx.send(FILE_PICTURES_EVENT, { rows: [row] });
    ctx.send('tool_start', { name: 'x' });
    assert.deepEqual(sent.map(([e]) => e), [FILE_PICTURES_EVENT, 'tool_start']);
    assert.deepEqual(turn._turnAttachmentSummaries, [row]);
});
