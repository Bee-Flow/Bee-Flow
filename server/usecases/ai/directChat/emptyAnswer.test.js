'use strict';

/**
 * The line a chat turn shows when the model wrote no answer (./emptyAnswer.mts): a turn that made a new version of
 * a file says which, in the person's language; otherwise a plain line, also in their language.
 *
 * Run: cd server && node --test usecases/ai/directChat/emptyAnswer.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { madeVersions, emptyAnswerText } = require('./emptyAnswer.mts');

const NL = {
    'chat_turn_answer.version_ready': 'Versie {version} van {name} staat klaar: het is de kaart onder dit antwoord.',
    'chat_turn_answer.versions_ready': 'Er staan nieuwe versies klaar: {list}. Het zijn de kaarten onder dit antwoord.',
    'chat_turn_answer.version_item': 'versie {version} van {name}',
    'chat_turn_answer.no_answer': 'Er kwam deze keer geen antwoord terug. Vraag het nog eens, eventueel met andere woorden.',
    'chat_turn_answer.card_below': 'Het antwoord staat in de kaart hieronder.',
};
const deps = { getStrings: async (code) => (code === 'nl' ? NL : {}) };
const card = (name, version) => ({ name, officeOf: { name, version, storageKey: `users/u/documents/${version}_${name}` } });

test('the versions a turn made: the newest of each file', () => {
    const files = [card('Memo.docx', 3), card('Memo.docx', 4), card('Cijfers.xlsx', 2), { name: 'picture.png' }, null];
    assert.deepEqual(madeVersions(files), [{ name: 'Memo.docx', version: 4 }, { name: 'Cijfers.xlsx', version: 2 }]);
    assert.deepEqual(madeVersions(undefined), []);
});

test('a turn that made a version says which, in the person\'s language; without one, a plain line', async () => {
    assert.equal(await emptyAnswerText({ files: [card('Memo.docx', 4)], locale: 'nl-NL' }, deps),
        'Versie 4 van Memo.docx staat klaar: het is de kaart onder dit antwoord.');
    assert.equal(await emptyAnswerText({ files: [card('Memo.docx', 4), card('Cijfers.xlsx', 2)], locale: 'nl' }, deps),
        'Er staan nieuwe versies klaar: versie 4 van Memo.docx, versie 2 van Cijfers.xlsx. Het zijn de kaarten onder dit antwoord.');
    assert.equal(await emptyAnswerText({ files: [], locale: 'nl' }, deps), NL['chat_turn_answer.no_answer']);
    assert.equal(await emptyAnswerText({ files: [card('Memo.docx', 2)], locale: 'en' }, deps), 'Version 2 of Memo.docx is ready: it is the card below this answer.');
    assert.match(await emptyAnswerText({ files: [], notebook: true, locale: 'en' }, deps), /Notebook/);
});

test('a turn whose answer is a card the AI showed says so instead of the empty-answer line', async () => {
    assert.equal(await emptyAnswerText({ files: [], card: true, locale: 'nl' }, deps), 'Het antwoord staat in de kaart hieronder.');
    assert.equal(await emptyAnswerText({ files: [], card: true, locale: 'en' }, deps), 'The answer is in the card below.');
    assert.equal(await emptyAnswerText({ files: [card('Memo.docx', 2)], card: true, locale: 'en' }, deps),
        'Version 2 of Memo.docx is ready: it is the card below this answer.', 'a new version is still named first');
});
