'use strict';
/**
 * core/documents/ooxml/pptx/textStyle.mts: the dominant font, size, bold, colour, alignment and
 * bullet of a text shape, resolved through the run, the shape, its layout and master
 * placeholders and the master text styles, with what is inherited marked as such.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/textStyle.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { readDeck, shapeByRef } = require('./deck.mts');
const P = require('../../../../testUtils/ooxmlPptxFixtures');

let deck;
test.before(async () => { deck = readDeck(await openPackage(await P.layoutDeck())); });

test('a title placeholder without formatting takes the master title style and the major font, all inherited', () => {
    assert.deepEqual(shapeByRef(deck, 's1/2').look, { face: 'Calibri Light', size: 44, bold: false, color: '#000000', align: 'l', inherited: ['face', 'size', 'bold', 'color', 'align'] });
});

test('a body placeholder takes the body style with its bullet', () => {
    const look = shapeByRef(deck, 's1/3').look;
    assert.equal(look.size, 28);
    assert.equal(look.bullet, 'char');
    assert.equal(look.face, 'Calibri');
});

test('direct run formatting wins and is not marked inherited', () => {
    assert.deepEqual(shapeByRef(deck, 's2/2').look, { face: 'Arial', size: 28, bold: true, color: '#1F2937', align: 'l', inherited: ['align'] });
});

test('the dominant value is the one most characters carry; a plain text box falls back to otherStyle', async () => {
    const shape = P.sp({ id: 2, box: [0, 0, 5000000, 1000000], algn: 'ctr', runs: [{ text: 'a', size: 40 }, { text: 'longer text', size: 20, scheme: 'accent1' }] });
    const d = readDeck(await openPackage(await P.deckPptx({ master: { shapes: [] }, layouts: [{ name: 'L', shapes: [] }], slides: [{ shapes: [shape, P.sp({ id: 3, box: [0, 0, 1, 1], text: 'plain' })] }] })));
    assert.deepEqual(shapeByRef(d, 's1/2').look, { face: 'Calibri', size: 20, bold: false, color: '#4472C4', align: 'ctr', inherited: ['face', 'bold'] });
    assert.equal(shapeByRef(d, 's1/3').look.size, 18);
    assert.equal(shapeByRef(d, 's1/3').look.inherited.includes('size'), true);
});
