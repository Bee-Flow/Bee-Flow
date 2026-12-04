/**
 * usecases/ai/directChat/fileSelection.mts — a selection in the file panel reaches the turn as a
 * compact block resolved against the LATEST version of the file (re-read from storage, never text
 * the client sent), refs that name nothing dropped with a note, the block passed through the
 * Privacy Shield scan, and only refs plus a one-line stub kept for the stored user message.
 * Excel cells, Word quotes (mapped to paragraphs) and PDF quotes and areas: fileSelection.formats.test.js.
 *
 * Run: cd server && node --test usecases/ai/directChat/fileSelection.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveFileSelection, selectionStub } = require('./fileSelection.mts');
const { selectionDeps } = require('./fileSelection.testkit.js');
const P = require('../../../testUtils/ooxmlPptxFixtures');

const USER = 'ann';
const deckFile = (version, key, extra = {}) => ({ name: 'Deck.pptx', kind: 'presentation', state: 'readable', storageKey: key, format: 'pptx', version, ...extra });
const FILES = [deckFile(1, 'users/ann/uploads/Deck.pptx'), deckFile(2, 'users/ann/documents/2_Deck.pptx')];

const deps = (over = {}) => selectionDeps(() => P.layoutDeck(), over);

test('the selection is resolved against the latest version, re-read from storage', async () => {
    const d = deps();
    const out = await resolveFileSelection({ name: 'deck.pptx', version: 1, items: ['s2/2', 's2/7'] }, { chatFiles: FILES, userId: USER }, d);
    assert.deepEqual(d.calls.read, [['users/ann/documents/2_Deck.pptx', USER]]);
    assert.ok(out.block.includes('Made on v1; read from v2.'));
    assert.ok(out.block.includes('Selection (Deck.pptx v2 = latest;'));
    assert.ok(out.block.includes('"This", "it" and a wish naming no place mean these items; change only these unless the person names something else (then say so).'));
    assert.ok(out.block.includes('Act, then say in one line what you did.'));
    assert.deepEqual(out.stored, {
        name: 'Deck.pptx', version: 2, items: ['s2/2', 's2/7'], roles: { 's2/2': 'title', 's2/7': 'picture' },
        stub: '[Selection: Deck.pptx v2, 2 items on slide 2]',
    });
});

test('unknown refs are dropped with a note and kept out of the stored refs', async () => {
    const out = await resolveFileSelection({ name: 'Deck.pptx', version: 2, items: ['s2/2', 's2/99', 's4/bg'] }, { chatFiles: FILES, userId: USER }, deps());
    assert.ok(out.block.includes('Not in v2, left out: s2/99.'));
    assert.deepEqual(out.stored.items, ['s2/2', 's4/bg']);
    assert.equal(out.stored.stub, '[Selection: Deck.pptx v2, 2 items on slides 2–4]');
    assert.ok(!out.block.includes('Made on'));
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
    const text = [{ name: 'Notes.txt', kind: 'text', state: 'readable', storageKey: 'users/ann/uploads/Notes.txt', format: 'txt' }];
    assert.equal(await resolveFileSelection({ name: 'Notes.txt', version: 1, items: ['p:1'] }, { chatFiles: text, userId: USER }, d), null);
    assert.equal(await resolveFileSelection(null, { chatFiles: FILES, userId: USER }, d), null);
    assert.deepEqual(d.calls.read, []);
});

test('no selected object left in the latest version: the model is told so, nothing is scanned', async () => {
    const d = deps();
    const out = await resolveFileSelection({ name: 'Deck.pptx', version: 2, items: ['s9/1'] }, { chatFiles: FILES, userId: USER }, d);
    assert.ok(out.block.includes('None of the selected items exists in the latest version'));
    assert.deepEqual(d.calls.scanned, []);
    assert.deepEqual(out.stored.items, []);
});

test('the whole block for two selected titles stays under 800 characters and keeps its rules', async () => {
    const out = await resolveFileSelection({ name: 'Deck.pptx', version: 2, items: ['s2/2', 's3/2'] }, { chatFiles: FILES, userId: USER }, deps());
    assert.ok(out.block.length < 800, `the block is ${out.block.length} characters`);
    assert.equal(out.block.split('Deck.pptx').length - 1, 1, 'the file is named once');
    for (const rule of ['mean these items', 'change only these unless the person names something else', 'Act, then say in one line what you did']) assert.ok(out.block.includes(rule), rule);
});

test('the stub counts items and names the slides', () => {
    assert.equal(selectionStub('Historie.pptx', 3, ['s2/2', 's3/2', 's4/7']), '[Selection: Historie.pptx v3, 3 items on slides 2–4]');
    assert.equal(selectionStub('Historie.pptx', 1, ['s5/bg']), '[Selection: Historie.pptx v1, 1 item on slide 5]');
});

test('attach → select → send in one message: the selection finds the file this message carries', async () => {
    // The panel showed the file from the composer; the message carries it and the selection made on it.
    const kept = { name: 'Plan.pptx', type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', storageKey: 'users/ann/uploads/7_Plan.pptx', format: 'pptx', extractedText: 'Plan' };
    const input = { name: 'Plan.pptx', version: 1, items: ['s2/2'] };
    assert.equal(await resolveFileSelection(input, { chatFiles: [], userId: USER }, deps()), null, 'without the turn\'s own uploads it is not found');
    const d = deps();
    const out = await resolveFileSelection(input, { chatFiles: [], userId: USER, uploads: [kept] }, d);
    assert.deepEqual(d.calls.read, [['users/ann/uploads/7_Plan.pptx', USER]]);
    assert.ok(out.block.includes('Selection (Plan.pptx v1 = latest;'), out.block);
    assert.deepEqual(out.stored.items, ['s2/2']);
    const foreign = { ...kept, storageKey: 'users/bob/uploads/7_Plan.pptx' };
    assert.equal(await resolveFileSelection(input, { chatFiles: [], userId: USER, uploads: [foreign] }, deps()), null, 'only a file under the person\'s own prefix');
});

test('one bullet clicked in a text shape: the block names that paragraph alone, and its chip keeps its first words', async () => {
    // Replay: one bullet clicked on slide 2; the chip read "Slide 2 · Text" and the model rewrote the shape's FIRST bullet.
    const d = deps();
    const out = await resolveFileSelection({ name: 'Deck.pptx', version: 2, items: [{ ref: 's1/3', quote: 'Later met  buizen' }] }, { chatFiles: FILES, userId: USER }, d);
    assert.match(out.block, /In s1\/3 the person picked the paragraph that holds "Later met buizen" \(the line they clicked\)\. "This" is that paragraph only/);
    assert.match(out.block, /every other paragraph of s1\/3 stays word for word/);
    assert.deepEqual([out.stored.items, out.stored.roles, out.stored.labels], [['s1/3'], { 's1/3': 'body' }, { 's1/3': 'Later met buizen' }]);
    assert.deepEqual(out.stored.paragraphs, { 's1/3': [2] }, 'the turn keeps which paragraph it is (its number, not its text), so office_edit holds an edit to it');
    assert.ok(d.calls.scanned.some(([text]) => text.includes('Later met buizen')), 'the paragraph goes through the Privacy Shield scan with the block');
});
