'use strict';
/**
 * core/documents/ooxml/pptx/background.mts: where the visible background of a slide comes from:
 * p:bg of the slide, layout or master, or a full-bleed picture on one of them (hidden by
 * showMasterSp="0"), and how many slides share it.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/background.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { openPptx } = require('./model.mts');
const { backgroundLabel, slideBackgrounds } = require('./background.mts');
const { readTheme } = require('./theme.mts');
const P = require('../../../../testUtils/ooxmlPptxFixtures');

async function backgrounds(buffer) {
    const model = openPptx(await openPackage(buffer));
    return slideBackgrounds(model, readTheme(model.pkg, 'ppt/theme/theme1.xml'));
}

test('the master picture shows on the slides that set none; a full-bleed slide picture covers the layout fill', async () => {
    const list = await backgrounds(await P.layoutDeck());
    assert.deepEqual(list[0], {
        fill: { from: 'master', part: 'ppt/slideMasters/slideMaster1.xml', kind: 'picture', media: 'ppt/media/background.png' },
        showMasterSp: true, sharedBy: 3,
    });
    assert.deepEqual(list[3].fill, { from: 'layout', part: 'ppt/slideLayouts/slideLayout2.xml', kind: 'solid', color: '#202020' });
    assert.deepEqual(list[3].cover, { from: 'slide', part: 'ppt/slides/slide4.xml', shape: '2', media: 'ppt/media/photo.png' });
    assert.equal(list[3].sharedBy, 1);
    assert.equal(backgroundLabel(list[0], 1), 'master picture background.png');
    assert.equal(backgroundLabel(list[3], 4), 'slide picture s4/2');
    assert.equal(backgroundLabel({ fill: list[3].fill, showMasterSp: true }, 4), 'layout solid #202020');
});

test('a full-bleed picture on the master counts until a slide or its layout hides master shapes', async () => {
    const photo = P.pic({ id: 9, rId: 'rIdPhoto', box: [0, 0, P.SLIDE_W, P.SLIDE_H] });
    const deck = await P.deckPptx({
        master: { media: { rIdPhoto: 'photo.png' }, shapes: [photo] },
        layouts: [{ name: 'Shows', shapes: [] }, { name: 'Hides', shapes: [], showMasterSp: false }],
        slides: [{ layout: 1, shapes: [] }, { layout: 1, shapes: [], showMasterSp: false }, { layout: 2, shapes: [] }, { layout: 1, shapes: [], bg: P.bgSolid('112233') }],
    });
    const list = await backgrounds(deck);
    assert.deepEqual(list.map((b) => b.cover?.from ?? null), ['master', null, null, 'master']);
    assert.deepEqual(list.map((b) => b.fill.from), ['none', 'none', 'none', 'slide']);
    assert.equal(list[3].fill.color, '#112233');
    assert.equal(list[0].sharedBy, 2);
    assert.equal(list[1].showMasterSp, false);
    assert.equal(backgroundLabel(list[0], 1), 'master picture photo.png');
    assert.equal(backgroundLabel(list[1], 2), 'none');
});

test('a picture that covers most but not all of the slide is no background', async () => {
    const deck = await P.deckPptx({
        master: { shapes: [] }, layouts: [{ name: 'L', shapes: [] }],
        slides: [{ media: { rIdA: 'a.png' }, shapes: [P.pic({ id: 2, rId: 'rIdA', box: [0, 0, P.SLIDE_W, Math.round(P.SLIDE_H * 0.9)] })] }],
    });
    assert.equal((await backgrounds(deck))[0].cover, undefined);
});
