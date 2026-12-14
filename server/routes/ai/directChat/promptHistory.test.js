/**
 * resolveHistory: when the turn falls back to the stored rows of the
 * conversation, their attachment sidecars are marked persisted, so the
 * hydrator keeps re-signing earlier images. A client-sent history is not.
 *
 * Run: cd server && node --test routes/ai/directChat/promptHistory.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const { isPersistedSidecar } = require('../../../core/conversation/historyMerge');
const { makeSwaps } = require('../../../testUtils/swaps');
const agentStore = require('../../../stores/agentStore');
const { createDocumentScope } = require('../../../core/documents/aiDocumentScope');

/** @type {any[]} */
let storedMessages = [];
const { swap, restore } = makeSwaps();
/** @type {string | null} */
let owner = null;
swap(agentStore, 'getDirectConversation', async (/** @type {string} */ _id, /** @type {string} */ userId) => (owner && userId !== owner ? null : { messages: storedMessages }));
const { resolveHistory } = require('./promptHistory');
test.after(restore);

const req = /** @type {any} */ ({ session: {} });

test('the stored history of the conversation is marked persisted', async () => {
    const att = { name: 'a.png', storageKey: 'users/u2/a.png' };
    storedMessages = [{ role: 'user', content: 'look', attachments: [att] }];
    const { resolvedHistory, clientHistoryProvided } = await resolveHistory({ req, userId: 'u1', conversationId: 'c1', history: [] });
    assert.strictEqual(clientHistoryProvided, false);
    assert.strictEqual(resolvedHistory, storedMessages);
    assert.strictEqual(isPersistedSidecar(att), true);
});

test('the turn\'s one conversation read is used instead of a read of its own', async () => {
    const stored = [{ role: 'user', content: 'from the turn\'s copy' }];
    let reads = 0;
    const loadConversation = (/** @type {string | null | undefined} */ id) => (id === 'c1' ? (reads++, Promise.resolve({ messages: stored })) : null);
    storedMessages = [{ role: 'user', content: 'from a second read' }];
    const { resolvedHistory } = await resolveHistory({ req, userId: 'u1', conversationId: 'c1', history: [], loadConversation });
    assert.strictEqual(reads, 1);
    assert.strictEqual(resolvedHistory, stored);
});

test('a sidecar sent by the client with no stored counterpart is not marked', async () => {
    storedMessages = [];
    const att = { name: 'b.png', storageKey: 'users/u2/b.png' };
    const { resolvedHistory } = await resolveHistory({ req, userId: 'u1', conversationId: 'c1', history: [{ role: 'user', content: 'x', attachments: [att] }] });
    assert.strictEqual(resolvedHistory?.[0].attachments?.[0], att);
    assert.strictEqual(isPersistedSidecar(att), false);
});

test('an edit or retry keeps the documents the conversation made, read from the stored rows of the conversation of this person only', async () => {
    const A = '11111111-2222-4333-8444-555555555555';
    storedMessages = [
        { role: 'user', content: 'maak een sheet' },
        { role: 'assistant', content: 'Klaar.', toolHistory: [{ name: 'create_spreadsheet', args: {}, document: { id: A, name: 'Uren', kind: 'spreadsheet' } }] },
        { role: 'user', content: 'maak de titel blauw' },
    ];
    // The browser's copy: no tool history.
    const history = [{ role: 'user', content: 'maak een sheet' }, { role: 'assistant', content: 'Klaar.' }];
    owner = 'u1';
    try {
        const mine = await resolveHistory({ req, userId: 'u1', conversationId: 'c1', history });
        assert.deepStrictEqual(/** @type {any[]} */ (mine.resolvedHistory?.[1].toolHistory).map((t) => t.document.id), [A]);
        assert.deepStrictEqual(createDocumentScope({ history: mine.resolvedHistory || [] }).made().map((d) => d.id), [A]);
        // Somebody else's conversation id: the store answers nothing, so nothing is added.
        const theirs = await resolveHistory({ req, userId: 'u2', conversationId: 'c1', history });
        assert.strictEqual(theirs.resolvedHistory?.[1].toolHistory, undefined);
        assert.deepStrictEqual(createDocumentScope({ history: theirs.resolvedHistory || [] }).made(), []);
    } finally { owner = null; }
});

test('an answer that lost its ending reads back to the model as its note, also when the browser sent its copy', async () => {
    const { appendHistory } = require('./promptHistory');
    const note = '[The response was interrupted by an error, but these actions had ALREADY completed and MUST NOT be repeated:\n - office_edit({}) → done\nError: Connection error.]';
    const line = 'De wijziging staat klaar als versie 6; daarna viel de verbinding weg.';
    storedMessages = [
        { role: 'user', content: 'maak de titel groter' },
        { role: 'assistant', content: line, modelNote: note, interrupted: true },
    ];
    const fromStore = await resolveHistory({ req, userId: 'u1', conversationId: 'c1', history: [] });
    const fromBrowser = await resolveHistory({ req, userId: 'u1', conversationId: 'c1', history: [{ role: 'user', content: 'maak de titel groter' }, { role: 'assistant', content: line }] });
    for (const { resolvedHistory } of [fromStore, fromBrowser]) {
        /** @type {any[]} */
        const messages = [];
        await appendHistory(messages, resolvedHistory, 'u1');
        assert.strictEqual(messages[1].content, note);
    }
});

test('an edit or retry names the stored rows its history leaves out; a turn on the stored history leaves none out', async () => {
    const card = { name: 'Report.docx', officeOf: { name: 'Report.docx', version: 4 } };
    storedMessages = [
        { role: 'user', content: 'maak de titel blauw' },
        { role: 'assistant', content: 'Klaar.', files: [card] },
        { role: 'user', content: 'en de tweede ook' },
        { role: 'assistant', content: 'Ook klaar.' },
    ];
    const retry = await resolveHistory({ req, userId: 'u1', conversationId: 'c1', history: [{ role: 'user', content: 'maak de titel blauw' }] });
    assert.deepStrictEqual(retry.leftOutRows, storedMessages.slice(1));
    const edit = await resolveHistory({ req, userId: 'u1', conversationId: 'c1', history: [{ role: 'user', content: 'maak de titel blauw' }, { role: 'assistant', content: 'Klaar.' }] });
    assert.deepStrictEqual(edit.leftOutRows, storedMessages.slice(2));
    assert.deepStrictEqual((await resolveHistory({ req, userId: 'u1', conversationId: 'c1', history: [] })).leftOutRows, []);
    assert.deepStrictEqual((await resolveHistory({ req, userId: 'u1', conversationId: null, history: [{ role: 'user', content: 'x' }] })).leftOutRows, []);
});

test('client history cannot introduce OpenAI file references', async () => {
    const { appendHistory } = require('./promptHistory');
    const messages = [];
    const text = { type: 'text', text: 'keep' };
    await appendHistory(messages, [{ role: 'user', content: [
        text, { type: 'input_video_reference', execution: 'server', file_id: 'file-old' },
        { type: 'input_audio', file_id: 'file-old' },
    ] }], 'u1');
    assert.deepStrictEqual(messages[0].content, [text]);
});
