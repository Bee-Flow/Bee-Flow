'use strict';
/**
 * core/documents/ooxml/pptx/layoutFacts.mts: role guesses (placeholders, plain text boxes of the
 * product's own decks, full-slide and small pictures, footers and slide numbers), per-slide
 * margins, overlaps, off-slide shapes and likely overflow, and the distinct boxes per role.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/layoutFacts.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { readDeck } = require('./deck.mts');
const { likelyOverflows } = require('./layoutFacts.mts');
const P = require('../../../../testUtils/ooxmlPptxFixtures');

let deck;
test.before(async () => { deck = readDeck(await openPackage(await P.layoutDeck())); });

const roles = (slide) => slide.shapes.map((s) => `${s.ref} ${s.role}`);

test('roles from placeholders, groups and a slide of plain text boxes over a full-slide photo', () => {
    assert.deepEqual(roles(deck.slides[0]), ['s1/2 title', 's1/3 body', 's1/4 body']);
    assert.deepEqual(roles(deck.slides[1]), ['s2/2 title', 's2/6 body', 's2/7 picture']);
    assert.deepEqual(roles(deck.slides[3]), ['s4/2 background', 's4/3 title', 's4/4 body', 's4/5 body', 's4/6 body', 's4/7 footer', 's4/8 number']);
});

test('the product builder deck: the top text box is the title, the slide number placeholder the number', async () => {
    const product = readDeck(await openPackage(await P.productDeck()));
    assert.deepEqual(product.slides.map((s) => s.shapes.filter((x) => x.role === 'title').map((x) => x.text)), [['Historie'], ['De eerste computers'], ['Transistors'], ['Bedankt']]);
    assert.equal(product.slides[1].shapes.find((s) => s.role === 'number').slideNumberField, true);
});

test('slide facts: overlap, off-slide, overflow and margins', () => {
    const facts = deck.slides[3].facts;
    assert.deepEqual(facts.overlaps, [['s4/4', 's4/5']]);
    assert.deepEqual(facts.offSlide, ['s4/6']);
    assert.deepEqual(facts.overflow, ['s4/4']);
    assert.ok(facts.margins[2] < 0, 'the half-off box reaches past the right edge');
    assert.deepEqual(deck.slides[1].facts.overlaps, [], 'group members are not reported against each other');
    assert.deepEqual(deck.slides[0].facts.margins.map((v) => Math.round(v * 100)), [5, 4, 5, 10]);
});

test('text that shrinks or grows to fit never overflows', () => {
    const s = { box: [0, 0, 0.05, 0.02], look: { size: 40 }, text: 'a long text that does not fit at all', autofit: 'shrink' };
    const size = { cx: P.SLIDE_W, cy: P.SLIDE_H };
    assert.equal(likelyOverflows(s, size), false);
    assert.equal(likelyOverflows({ ...s, autofit: undefined }, size), true);
    assert.equal(likelyOverflows({ ...s, autofit: 'grow' }, size), false);
});

test('consistency lists the distinct boxes per role, most used first', async () => {
    const ten = readDeck(await openPackage(await P.tenSlideDeck()));
    const body = ten.consistency.find((c) => c.role === 'body');
    assert.deepEqual(body.boxes.map((b) => [b.box.join(','), b.slides.length]), [['7,27,86,63', 5], ['7,27,43,63', 5]]);
    assert.equal(ten.consistency.find((c) => c.role === 'title').boxes.length, 1);
});
