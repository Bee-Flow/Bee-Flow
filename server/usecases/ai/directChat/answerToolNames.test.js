// @typecheck
/**
 * File tool names never reach the person (./answerToolNames.mts): bracketed they go, in the text they become what
 * the tool does in the answer's language; other words that merely contain a name stay.
 *
 * Run: cd server && node --test usecases/ai/directChat/answerToolNames.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { withoutToolNames } = require('./answerToolNames.mts');

test('the raw name of the undo tool in a Dutch answer becomes person words', () => {
    assert.strictEqual(
        withoutToolNames('De achtergrond dekt de tekst af. Wil je dat ik undo_file_change uitvoer? Dan is de vorige versie terug.'),
        'De achtergrond dekt de tekst af. Wil je dat ik het terugzetten van de vorige versie uitvoer? Dan is de vorige versie terug.',
    );
    assert.strictEqual(withoutToolNames('Ik heb de vorige versie teruggezet (`undo_file_change`), want de titel was onleesbaar.'), 'Ik heb de vorige versie teruggezet, want de titel was onleesbaar.');
});

test('English, backticks, and words that only contain a name', () => {
    assert.strictEqual(withoutToolNames('I made `office_edit` on the deck and the result is ready for you.'), 'I made an edit of the file on the deck and the result is ready for you.');
    assert.strictEqual(withoutToolNames('The field my_office_edit_count stays.'), 'The field my_office_edit_count stays.');
    const plain = 'Nothing to change here.';
    assert.strictEqual(withoutToolNames(plain), plain);
});

test('at the end of the turn: what is stored and shown loses the name, and the shown text is replaced once', () => {
    const { withPersonWords } = require('./finalizeContent');
    /** @type {Array<[string, unknown]>} */
    const sent = [];
    const text = 'Ik heb de vorige versie teruggezet (undo_file_change).';
    const out = withPersonWords({ fullContent: text, displayContent: text, send: (/** @type {string} */ e, /** @type {unknown} */ d) => { sent.push([e, d]); } });
    assert.deepStrictEqual(out, { fullContent: 'Ik heb de vorige versie teruggezet.', displayContent: 'Ik heb de vorige versie teruggezet.' });
    assert.deepStrictEqual(sent, [['content_replace', { text: 'Ik heb de vorige versie teruggezet.' }]]);
    sent.length = 0;
    withPersonWords({ fullContent: 'Klaar.', displayContent: 'Klaar.', send: (/** @type {string} */ e, /** @type {unknown} */ d) => { sent.push([e, d]); } });
    assert.deepStrictEqual(sent, []);
});
