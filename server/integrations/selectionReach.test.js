// @typecheck
/**
 * Whether the person's message asks for more than the selection (./selectionReach.mts): the whole file, a slide
 * none of whose objects is selected, a cell or column outside the selected cells. Only then does office_edit take
 * outsideSelection.
 *
 * Run: cd server && node --test integrations/selectionReach.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { asksBeyondSelection, wordsOf } = require('./selectionReach.mts');

const sheet = { items: ['Q3!B1'] };
const deck = { items: ['s2/7', 's2/bg'] };

test('words of a message: plain scan, slide plurals and ranges kept whole', () => {
    assert.deepEqual(wordsOf("Maak dia's 2-4 en A1:D9 vet!"), ['maak', "dia's", '2-4', 'en', 'a1:d9', 'vet']);
});

test('the whole file in so many words', () => {
    for (const m of ['Maak alles mooier', 'maak het hele blad netjes', 'Doe de hele presentatie in deze stijl', 'alle dia\'s een donkere achtergrond', 'Make the whole sheet look better', 'apply it to every slide']) {
        assert.equal(asksBeyondSelection(m, sheet, 'xlsx') || asksBeyondSelection(m, deck, 'pptx'), true, m);
    }
});

test('a stale selection: "make it nicer" names nothing outside it', () => {
    for (const m of ['Maak dit mooier', 'kan dit er beter uitzien?', 'Maak deze kop vet', 'zet het bedrag in euro']) {
        assert.equal(asksBeyondSelection(m, sheet, 'xlsx'), false, m);
        assert.equal(asksBeyondSelection(m, deck, 'pptx'), false, m);
    }
    assert.equal(asksBeyondSelection('', sheet, 'xlsx'), false);
    assert.equal(asksBeyondSelection(undefined, sheet, 'xlsx'), false);
});

test('a place outside the selection: a slide, a cell, a column', () => {
    assert.equal(asksBeyondSelection('en doe dia 3 ook zo', deck, 'pptx'), true);
    assert.equal(asksBeyondSelection('alleen dia 2 graag', deck, 'pptx'), false, 'the selected slide itself');
    assert.equal(asksBeyondSelection('slides 2 to 5 as well', deck, 'pptx'), true);
    assert.equal(asksBeyondSelection('maak ook C1 vet', sheet, 'xlsx'), true);
    assert.equal(asksBeyondSelection('maak B1 vet', sheet, 'xlsx'), false, 'the selected cell');
    assert.equal(asksBeyondSelection('kolom E in euro', sheet, 'xlsx'), true);
    assert.equal(asksBeyondSelection('kolom B breder', sheet, 'xlsx'), false);
    assert.equal(asksBeyondSelection('maak Q3 mooier', sheet, 'xlsx'), false, 'the sheet name is not a cell');
    assert.equal(asksBeyondSelection('btw21 erbij', sheet, 'xlsx'), false, 'a word with three letters before its digits is no cell');
    assert.equal(asksBeyondSelection('maak dia 3 mooier', { items: ['p:1A2B'] }, 'docx'), false, 'Word: only the whole file counts');
});
