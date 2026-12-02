'use strict';
/**
 * core/documents/ooxml/pptx/model.mts: the slide size, each shape's own transform, rotation,
 * group chain, paint order, placeholder (type "obj" when the file names none), fill, line,
 * picture crop and media part; layouts and masters read once per package.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/model.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { openPptx, partsBelow } = require('./model.mts');
const P = require('../../../../testUtils/ooxmlPptxFixtures');

let model;
test.before(async () => { model = openPptx(await openPackage(await P.layoutDeck())); });

const shape = (slide, id) => model.slides[slide - 1].shapes.find((s) => s.id === String(id));

test('the slide size comes from p:sldSz', () => {
    assert.deepEqual(model.slideSize, { cx: P.SLIDE_W, cy: P.SLIDE_H });
});

test('a placeholder without a type is "obj", as the schema says; one without its own box has no xfrm', () => {
    assert.deepEqual(shape(1, 3).placeholder, { type: 'obj', idx: '1' });
    assert.deepEqual(shape(1, 2).placeholder, { type: 'title' });
    assert.equal(shape(1, 2).xfrm, undefined);
});

test('own transform with rotation in degrees, fill and paint order', () => {
    const stamp = shape(1, 4);
    assert.deepEqual(stamp.xfrm, { x: 9144000, y: 4572000, w: 1828800, h: 914400, rot: 45 });
    assert.deepEqual(stamp.fill, { kind: 'solid', color: { hex: 'FF0000' } });
    assert.deepEqual(model.slides[0].shapes.map((s) => s.z), [0, 1, 2]);
});

test('group members keep their group chain and child-space transform; a picture has its crop and media part', () => {
    const caption = shape(2, 6);
    assert.equal(caption.group.id, '5');
    assert.deepEqual(caption.group.xfrm.ch, { x: 0, y: 0, w: 2000000, h: 1000000 });
    assert.equal(caption.group.parent, undefined);
    const chip = shape(2, 7);
    assert.deepEqual(chip.picture, { embed: 'rIdPic', media: 'ppt/media/chip.png', crop: { l: 0.1, t: 0, r: 0.1, b: 0 } });
    assert.deepEqual(model.slides[1].shapes.map((s) => [s.id, s.z]), [['2', 0], ['6', 1], ['7', 2]]);
});

test('layouts and masters are read once and shared by the slides that use them', () => {
    assert.equal(model.layouts.size, 2);
    assert.equal(model.masters.size, 1);
    const [a, b] = [partsBelow(model, model.slides[0]), partsBelow(model, model.slides[1])];
    assert.equal(a.layout, b.layout);
    assert.equal(a.master, b.master);
    assert.equal(a.layout.name, 'Title and Content');
    assert.equal(a.master.themePart, 'ppt/theme/theme1.xml');
    assert.equal(a.master.clrMap.tx1, 'dk1');
    assert.equal(a.master.bg.local, 'bg');
    assert.equal(model.slides[2].hidden, true);
});

test('showMasterSp="0" on a part is read', async () => {
    const deck = await P.deckPptx({ master: { shapes: [] }, layouts: [{ name: 'L', shapes: [], showMasterSp: false }], slides: [{ shapes: [], showMasterSp: false }] });
    const m = openPptx(await openPackage(deck));
    assert.equal(m.slides[0].showMasterSp, false);
    assert.equal([...m.layouts.values()][0].showMasterSp, false);
});
