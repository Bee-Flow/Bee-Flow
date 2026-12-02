/**
 * A selection in the file panel on its way through a direct-chat turn: the closed `fileSelection`
 * shape of ./turnSchema.js (at most 20 refs, nothing else), the stored user row that keeps only the
 * refs and a stub (usecases/ai/directChat/finalizeRows.js), and the history that reads the stub back
 * on a later turn (./promptHistory.js).
 *
 * Run: cd server && node --test routes/ai/directChat/fileSelectionTurn.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DirectTurnBody } = require('./turnSchema');
const { buildUserRow } = require('../../../usecases/ai/directChat/finalizeRows');
const { appendHistory } = require('./promptHistory');

const STORED = { name: 'Deck.pptx', version: 3, items: ['s2/2', 's4/bg'], roles: { 's2/2': 'title', 's4/bg': 'slide' }, stub: '[Selection: Deck.pptx v3, 2 items on slides 2–4]' };

test('fileSelection is a closed shape of a name, a version and 1 to 20 refs', () => {
    const ok = DirectTurnBody.safeParse({ message: 'bigger', fileSelection: { name: 'Deck.pptx', version: 3, items: ['s2/2'] } });
    assert.equal(ok.success, true);
    assert.deepEqual(ok.data.fileSelection, { name: 'Deck.pptx', version: 3, items: ['s2/2'] });
    const refused = [
        { name: 'Deck.pptx', version: 3, items: ['s2/2'], text: 'the selected words' },
        { name: 'Deck.pptx', version: 3, items: [] },
        { name: 'Deck.pptx', version: 3, items: Array.from({ length: 21 }, (_, i) => `s1/${i}`) },
        { name: 'Deck.pptx', version: 0, items: ['s2/2'] },
        { name: 'Deck.pptx', items: ['s2/2'] },
    ];
    for (const fileSelection of refused) assert.equal(DirectTurnBody.safeParse({ message: 'x', fileSelection }).success, false, JSON.stringify(fileSelection));
    assert.equal(DirectTurnBody.safeParse({ message: 'x', fileSelection: null }).success, true);
});

test('the stored user row keeps the refs and the stub, not the selected text', () => {
    const base = { moderationViolation: null, tokenizedMessage: 'make it bigger', persistedAttachments: [], _userPrivacyMeta: null, piiTokenMap: null };
    const row = buildUserRow({ ...base, fileSelectionRow: STORED });
    assert.equal(row.content, 'make it bigger');
    assert.deepEqual(row.fileSelection, STORED);
    assert.equal('fileSelection' in buildUserRow(base), false);
    assert.equal('fileSelection' in buildUserRow({ ...base, fileSelectionRow: { ...STORED, items: [] } }), false);
});

test('a later turn reads the stub back after the message it was sent with', async () => {
    const messages = [];
    await appendHistory(messages, [
        { role: 'user', content: 'make it bigger', fileSelection: STORED },
        { role: 'assistant', content: 'Done.' },
        { role: 'user', content: 'and yellow' },
    ], 'ann');
    assert.deepEqual(messages.map((m) => m.content), ['make it bigger\n[Selection: Deck.pptx v3, 2 items on slides 2–4]', 'Done.', 'and yellow']);
});
