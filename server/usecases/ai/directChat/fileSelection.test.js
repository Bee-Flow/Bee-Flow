/**
 * usecases/ai/directChat/fileSelection.mts — a selection in the file panel reaches the turn as a
 * compact block resolved against the LATEST version of the file (re-read from storage, never text
 * the client sent), refs that name nothing dropped with a note, the block passed through the
 * Privacy Shield scan, and only refs plus a one-line stub kept for the stored user message.
 *
 * Run: cd server && node --test usecases/ai/directChat/fileSelection.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveFileSelection, selectionStub } = require('./fileSelection.mts');
const { runOoxmlJobInProcess } = require('../../../core/documents/ooxml/worker.mts');
const P = require('../../../testUtils/ooxmlPptxFixtures');

const USER = 'ann';
const deckFile = (version, key, extra = {}) => ({ name: 'Deck.pptx', kind: 'presentation', state: 'readable', storageKey: key, format: 'pptx', version, ...extra });
const FILES = [deckFile(1, 'users/ann/uploads/Deck.pptx'), deckFile(2, 'users/ann/documents/2_Deck.pptx')];

function deps({ scan = async (text) => ({ text }) } = {}) {
    const calls = { read: [], scanned: [] };
    return {
        calls,
        readBytes: async (key, userId) => { calls.read.push([key, userId]); return P.layoutDeck(); },
        describe: async (bytes, refs, file) => (await runOoxmlJobInProcess({ handler: 'pptx.selection', buffer: bytes, args: { refs, file } })).result,
        scan: async (text, name) => { calls.scanned.push([text, name]); return scan(text, name); },
    };
}

test('the selection is resolved against the latest version, re-read from storage', async () => {
    const d = deps();
    const out = await resolveFileSelection({ name: 'deck.pptx', version: 1, items: ['s2/2', 's2/7'] }, { chatFiles: FILES, userId: USER }, d);
    assert.deepEqual(d.calls.read, [['users/ann/documents/2_Deck.pptx', USER]]);
    assert.ok(out.block.includes('"Deck.pptx" (version 2, the latest)'));
    assert.ok(out.block.includes('The selection was made on version 1; it is resolved against version 2.'));
    assert.ok(out.block.includes('Selection (Deck.pptx v2 = latest;'));
    assert.ok(out.block.includes('"This", "these" and "it" mean these objects. Change only these unless the person asks for more.'));
    assert.ok(out.block.includes('then say in one line what you did'));
    assert.deepEqual(out.stored, {
        name: 'Deck.pptx', version: 2, items: ['s2/2', 's2/7'], roles: { 's2/2': 'title', 's2/7': 'picture' },
        stub: '[Selection: Deck.pptx v2, 2 items on slide 2]',
    });
});

test('unknown refs are dropped with a note and kept out of the stored refs', async () => {
    const out = await resolveFileSelection({ name: 'Deck.pptx', version: 2, items: ['s2/2', 's2/99', 's4/bg'] }, { chatFiles: FILES, userId: USER }, deps());
    assert.ok(out.block.includes('Not in version 2, left out: s2/99.'));
    assert.deepEqual(out.stored.items, ['s2/2', 's4/bg']);
    assert.equal(out.stored.stub, '[Selection: Deck.pptx v2, 2 items on slides 2–4]');
    assert.ok(!out.block.includes('made on version'));
});

test('the block goes through the Privacy Shield scan: its text as scanned, or withheld when blocked', async () => {
    const tokenised = await resolveFileSelection({ name: 'Deck.pptx', version: 2, items: ['s2/2'] }, { chatFiles: FILES, userId: USER },
        deps({ scan: async () => ({ text: 'Selection: [person_1]' }) }));
    assert.ok(tokenised.block.endsWith('Selection: [person_1]'));
    assert.ok(!tokenised.block.includes('1971'));

    const d = deps({ scan: async () => ({ blocked: true }) });
    const blocked = await resolveFileSelection({ name: 'Deck.pptx', version: 2, items: ['s2/2'] }, { chatFiles: FILES, userId: USER }, d);
    assert.equal(d.calls.scanned[0][1], 'Deck.pptx');
    assert.ok(blocked.block.includes('withheld by the privacy policy'));
    assert.ok(!blocked.block.includes('Selection ('));
    assert.deepEqual(blocked.stored.items, ['s2/2']);
});

test('nothing for a file that is not this conversation\'s, a key of someone else, or a format without selection', async () => {
    const d = deps();
    assert.equal(await resolveFileSelection({ name: 'Other.pptx', version: 1, items: ['s1/2'] }, { chatFiles: FILES, userId: USER }, d), null);
    assert.equal(await resolveFileSelection({ name: 'Deck.pptx', version: 1, items: ['s1/2'] }, { chatFiles: FILES, userId: 'bob' }, d), null);
    const word = [{ name: 'Notes.docx', kind: 'document', state: 'readable', storageKey: 'users/ann/uploads/Notes.docx', format: 'docx' }];
    assert.equal(await resolveFileSelection({ name: 'Notes.docx', version: 1, items: ['p:1'] }, { chatFiles: word, userId: USER }, d), null);
    assert.equal(await resolveFileSelection(null, { chatFiles: FILES, userId: USER }, d), null);
    assert.deepEqual(d.calls.read, []);
});

test('no selected object left in the latest version: the model is told so, nothing is scanned', async () => {
    const d = deps();
    const out = await resolveFileSelection({ name: 'Deck.pptx', version: 2, items: ['s9/1'] }, { chatFiles: FILES, userId: USER }, d);
    assert.ok(out.block.includes('None of the selected objects exists in the latest version'));
    assert.deepEqual(d.calls.scanned, []);
    assert.deepEqual(out.stored.items, []);
});

test('the stub counts items and names the slides', () => {
    assert.equal(selectionStub('Historie.pptx', 3, ['s2/2', 's3/2', 's4/7']), '[Selection: Historie.pptx v3, 3 items on slides 2–4]');
    assert.equal(selectionStub('Historie.pptx', 1, ['s5/bg']), '[Selection: Historie.pptx v1, 1 item on slide 5]');
});
