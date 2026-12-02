'use strict';
/**
 * core/documents/ooxml/pptx/geometry.mts: own boxes, boxes inherited from the layout (by idx,
 * then type) and the master (by type), group members through chOff/chExt and group rotation,
 * and the bounding box of a rotated shape.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/geometry.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { openPptx, partsBelow } = require('./model.mts');
const { boundingBox, fractionBox, matchPlaceholder, resolveBox } = require('./geometry.mts');
const P = require('../../../../testUtils/ooxmlPptxFixtures');

async function boxes(spec) {
    const model = openPptx(await openPackage(await P.deckPptx(spec)));
    return model.slides.map((slide) => {
        const { layout, master } = partsBelow(model, slide);
        return Object.fromEntries(slide.shapes.map((s) => [s.id, resolveBox(s, layout, master)]));
    });
}

const round = (b) => b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), rot: Math.round(b.rot), from: b.from };

test('a placeholder takes the layout box by idx, else by type; the master box when the layout has none', async () => {
    const [slide] = await boxes({
        master: { shapes: [P.sp({ id: 2, ph: { type: 'title' }, box: [1, 2, 3, 4], text: '' }), P.sp({ id: 3, ph: { type: 'body', idx: '1' }, box: [10, 20, 30, 40], text: '' })] },
        layouts: [{ name: 'L', shapes: [P.sp({ id: 2, ph: { type: 'title' }, box: [5, 6, 7, 8], text: '' }), P.sp({ id: 3, ph: { idx: '1' }, text: '' }), P.sp({ id: 4, ph: { type: 'body', idx: '7' }, box: [50, 60, 70, 80], text: '' })] }],
        slides: [{ shapes: [
            P.sp({ id: 2, ph: { type: 'title' }, text: 'Title' }),
            P.sp({ id: 3, ph: { idx: '1' }, text: 'Obj by idx, box from master' }),
            P.sp({ id: 4, ph: { type: 'body', idx: '7' }, text: 'Body by idx' }),
            P.sp({ id: 5, ph: { type: 'body', idx: '99' }, text: 'Unknown idx falls back to the type' }),
            P.sp({ id: 6, ph: { type: 'title' }, box: [100, 200, 300, 400], text: 'Own box wins' }),
        ] }],
    });
    assert.deepEqual(round(slide['2']), { x: 5, y: 6, w: 7, h: 8, rot: 0, from: 'layout' });
    assert.deepEqual(round(slide['3']), { x: 10, y: 20, w: 30, h: 40, rot: 0, from: 'master' });
    assert.deepEqual(round(slide['4']), { x: 50, y: 60, w: 70, h: 80, rot: 0, from: 'layout' });
    assert.deepEqual(round(slide['5']), { x: 50, y: 60, w: 70, h: 80, rot: 0, from: 'layout' });
    assert.deepEqual(round(slide['6']), { x: 100, y: 200, w: 300, h: 400, rot: 0, from: 'own' });
});

test('matchPlaceholder: a centred title matches a title, a subtitle the body', () => {
    const shapes = [{ placeholder: { type: 'title' }, id: 't' }, { placeholder: { type: 'body', idx: '1' }, id: 'b' }];
    assert.equal(matchPlaceholder(shapes, { type: 'ctrTitle' }).id, 't');
    assert.equal(matchPlaceholder(shapes, { type: 'subTitle', idx: '5' }).id, 'b');
});

test('group members are scaled through chOff/chExt and turned with their group', async () => {
    const child = P.sp({ id: 3, box: [0, 0, 100, 100], text: 'a' });
    const [slide] = await boxes({
        master: { shapes: [] }, layouts: [{ name: 'L', shapes: [] }],
        slides: [{ shapes: [
            P.grp({ id: 2, box: [1000, 1000, 400, 200], child: [0, 0, 200, 100], shapes: [child] }),
            P.grp({ id: 4, box: [0, 0, 200, 200], child: [0, 0, 200, 200], rot: 5400000, shapes: [P.sp({ id: 5, box: [0, 0, 100, 100], text: 'b' })] }),
        ] }],
    });
    assert.deepEqual(round(slide['3']), { x: 1000, y: 1000, w: 200, h: 200, rot: 0, from: 'own' });
    assert.deepEqual(round(slide['5']), { x: 100, y: 0, w: 100, h: 100, rot: 90, from: 'own' });
});

test('a rotated shape has its axis-aligned bounding box; fractions are of the slide', () => {
    const bb = boundingBox({ x: 0, y: 0, w: 200, h: 100 }, 90);
    assert.deepEqual([bb.x, bb.y, bb.w, bb.h].map(Math.round), [50, -50, 100, 200]);
    assert.deepEqual(boundingBox({ x: 1, y: 2, w: 3, h: 4 }, 180), { x: 1, y: 2, w: 3, h: 4 });
    assert.deepEqual(fractionBox({ x: 50, y: 25, w: 100, h: 50 }, { cx: 200, cy: 100 }), [0.25, 0.25, 0.5, 0.5]);
});
