'use strict';
/**
 * core/documents/ooxml/pptx/hitMap.mts: per slide the objects a person can point at, as fractions
 * of the slide: one background item first, the slide's shapes bottom to top (rotated shapes by
 * their bounding box, empty placeholders left out, boxes clipped to the slide), a page index that
 * skips hidden slides, and the 'pptx.hitmap' worker job.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/hitMap.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { runOoxmlJobInProcess } = require('../worker.mts');
const { readDeck } = require('./deck.mts');
const { buildHitMap } = require('./hitMap.mts');
const P = require('../../../../testUtils/ooxmlPptxFixtures');

let map;
test.before(async () => { map = buildHitMap(readDeck(await openPackage(await P.layoutDeck())), { packageHash: 'abc' }); });

test('pages skip hidden slides; every slide is still listed with its slide number', () => {
    assert.equal(map.packageHash, 'abc');
    assert.deepEqual(map.slideSize, { cx: P.SLIDE_W, cy: P.SLIDE_H });
    assert.deepEqual(map.pages.map((p) => [p.page, p.slide, p.hidden]), [[1, 1, false], [2, 2, false], [null, 3, true], [3, 4, false]]);
    assert.equal(map.pages[0].aspect, 1.7778);
});

test('one background item first, then the shapes with labels, boxes and paint order', () => {
    const [bg, title, body, stamp] = map.pages[0].objects;
    assert.deepEqual(bg, { ref: 's1/bg', kind: 'background', role: 'background', label: 'Slide 1 · background', box: [0, 0, 1, 1], z: 0 });
    assert.deepEqual(title, { ref: 's1/2', kind: 'text', role: 'title', label: 'Title “De eerste computers”', box: [0.05, 0.0444, 0.9, 0.1667], z: 1 });
    assert.equal(body.label, 'Text “Rekenen met relais Late…”');
    assert.deepEqual(stamp.box, [0.7455, 0.5919, 0.1591, 0.2828], 'the rotated stamp gets its bounding box');
});

test('a full-bleed slide picture is its own object; an off-slide box is clipped; group members are listed one by one', () => {
    const slide4 = map.pages[3].objects;
    assert.deepEqual(slide4[1], { ref: 's4/2', kind: 'picture', role: 'background', label: 'Background picture', box: [0, 0, 1, 1], z: 1 });
    assert.deepEqual(slide4.find((o) => o.ref === 's4/6').box, [0.95, 0.4444, 0.05, 0.0667]);
    assert.deepEqual(map.pages[1].objects.map((o) => o.ref), ['s2/bg', 's2/2', 's2/6', 's2/7']);
    assert.equal(map.pages[1].objects[3].label, 'Picture');
});

test('empty placeholders are left out and several pictures are numbered', async () => {
    const deck = await P.deckPptx({
        master: { shapes: [] }, layouts: [{ name: 'L', shapes: [] }],
        slides: [{ media: { rIdA: 'a.png' }, shapes: [P.sp({ id: 2, ph: { type: 'title' }, box: [0, 0, 100, 100], text: '' }), P.pic({ id: 3, rId: 'rIdA', box: [0, 0, 3000000, 3000000] }), P.pic({ id: 4, rId: 'rIdA', box: [4000000, 0, 3000000, 3000000] })] }],
    });
    const objects = buildHitMap(readDeck(await openPackage(deck))).pages[0].objects;
    assert.deepEqual(objects.map((o) => o.label), ['Slide 1 · background', 'Picture 1', 'Picture 2']);
});

test('the pptx.hitmap worker job returns the map with the package hash', async () => {
    const buffer = await P.layoutDeck();
    const out = await runOoxmlJobInProcess({ handler: 'pptx.hitmap', buffer });
    assert.equal(out.output, null);
    assert.equal(out.result.pages.length, 4);
    assert.match(out.result.packageHash, /^[0-9a-f]{64}$/);
});
