'use strict';
/**
 * core/documents/ooxml/pptx/selection.mts: the compact selection block for the per-turn prompt:
 * the selected shapes, the fonts legend, neighbours, the same role on other slides, a note when
 * the selected objects differ, and the edit target, in about 750 characters for three shapes.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/selection.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { readDeck } = require('./deck.mts');
const { describeSelection } = require('./selection.mts');
const P = require('../../../../testUtils/ooxmlPptxFixtures');

test('three titles on three slides: lines, legend, neighbours, the same role elsewhere and what differs', async () => {
    const deck = readDeck(await openPackage(await P.layoutDeck()));
    const block = describeSelection(deck, ['s1/2', 's2/2', 's4/3'], { file: 'Historie.pptx v3 = latest' });
    const lines = block.split('\n');
    assert.equal(lines[0], 'Selection (Historie.pptx v3 = latest; slide 33.9×19.1 cm 16:9; box = x,y,w,h % of slide):');
    assert.equal(lines[1], 's1/2 title "De eerste computers" box 5,4.4,90,16.7 inh=layout f1');
    assert.equal(lines[2], 's2/2 title "1971: De microprocessor" box 3.8,6.7,75,13.3 f2');
    assert.equal(lines[4], 'fonts: f1 Calibri Light* 44* #000000* left · f2 Arial 28 bold #1F2937 left · f3 Arial 36 bold #FFFFFF left (* inherited)');
    assert.match(block, /^near: s1\/3 body 7,27,86,63 · /m);
    assert.match(block, /^same role elsewhere: title on s3: box 5,4,90,17 f1$/m);
    assert.match(block, /^note: s2\/2 differs from the other selected titles \(box, face, size, bold, color\)/m);
    assert.equal(lines.at(-1), 'Edit with target {refs:["s1/2","s2/2","s4/3"]}.');
});

test('the same shapes on similar slides: "same" neighbours, exceptions elsewhere, about 750 characters', async () => {
    const deck = readDeck(await openPackage(await P.tenSlideDeck()));
    const block = describeSelection(deck, ['s2/2', 's4/2', 's6/2'], { file: 'Historie.pptx v3 = latest' });
    assert.match(block, /^near: s2\/3 body 7,27,43,63 · s2\/4 picture 51,27,43,63 · s4 same · s6 same$/m);
    assert.match(block, /^same role elsewhere: title on s1,s3,s5,s7-s10: box 7,5,86,19 f1$/m);
    assert.doesNotMatch(block, /^note:/m);
    assert.ok(block.length <= 800, `${block.length} characters`);
});

test('unknown refs are named; nothing selected gives a short sentence', async () => {
    const deck = readDeck(await openPackage(await P.layoutDeck()));
    assert.match(describeSelection(deck, ['s1/2', 's9/9']), /^not found: s9\/9$/m);
    assert.equal(describeSelection(deck, ['s9/9', 'x']), 'Selection: no shape found for s9/9, x.');
    assert.equal(describeSelection(deck, []), '');
});
