'use strict';
/**
 * core/documents/ooxml/pptx/edit.mts, pictures and backgrounds (AT-3): one picture as the
 * background of every slide is stored once, with one relationship per slide and one content type
 * Default; the same picture again is not stored twice; a full-slide picture or a master picture
 * that would hide a new background is replaced or refused with what to pass instead, never
 * "changed" without a visible change; replace_picture keeps the frame and crops to fill; the
 * contrast check names text that a new background makes hard to read.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/pictureEdit.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPackage } = require('../package.mts');
const { readDeck } = require('./deck.mts');
const { deckPptx, layoutDeck, pic, sp, SLIDE_W, SLIDE_H } = require('../../../../testUtils/ooxmlPptxFixtures');
const { assertPackageDiff, assertPackageConsistent, partText } = require('../../../../testUtils/ooxmlPackageDiff');
const S = require('../../../../testUtils/pptxFormatScenarios');

const deckOf = async (buffer) => readDeck(await openPackage(buffer));
const count = (text, needle) => text.split(needle).length - 1;

test('AT-3: one picture as every slide\'s background is ONE media part, one relationship per slide, one content type Default', async () => {
    const { before, background: r } = await S.at3Layout();
    assert.equal(r.result.ok, true, JSON.stringify(r.result.errors));
    const slides = [1, 2, 3, 4].map((n) => `ppt/slides/slide${n}.xml`);
    const rels = [1, 2, 3, 4].map((n) => `ppt/slides/_rels/slide${n}.xml.rels`);
    assert.deepEqual(r.changes.added, ['ppt/media/image1.jpeg']);
    assertPackageDiff(before, r.out, { touched: [...slides, ...rels, '[Content_Types].xml'], added: ['ppt/media/image1.jpeg'], spans: r.spans });
    await assertPackageConsistent(r.out, before);
    assert.equal(count(partText(r.out, '[Content_Types].xml'), 'Extension="jpeg"'), 1);
    for (const part of rels) assert.equal(count(partText(r.out, part), 'Target="../media/image1.jpeg"'), 1, part);

    const deck = await deckOf(r.out);
    for (const n of [0, 1, 2]) assert.deepEqual(deck.slides[n].background.fill, { from: 'slide', part: `ppt/slides/slide${n + 1}.xml`, kind: 'picture', media: 'ppt/media/image1.jpeg' });
    assert.deepEqual(deck.slides[3].background.cover, { from: 'slide', part: 'ppt/slides/slide4.xml', shape: '2', media: 'ppt/media/image1.jpeg' }, 'slide 4\'s full-slide picture is the background, so it is replaced');
    const slide1 = partText(r.out, 'ppt/slides/slide1.xml');
    assert.ok(slide1.includes('<p:cSld><p:bg><p:bgPr><a:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg><p:spTree>'), slide1.slice(0, 600));

    const contrast = r.result.issues.filter((w) => w.kind === 'contrast').map((w) => w.ref);
    assert.ok(contrast.includes('s1/2') && contrast.includes('s2/2'), `black titles on the dark picture: ${contrast}`);
    assert.ok(!contrast.includes('s4/3'), 'white text on the dark picture reads well');
    assert.equal(r.result.issues.find((w) => w.ref === 's1/2').detail, 'text #000000 on about #1E293B: 1.4:1, needs 3:1');
    assert.ok(r.result.after.includes('s1 bg slide picture image1.jpeg'), r.result.after.join('\n'));
});

test('AT-3: the same picture again is not stored twice; replace_picture keeps the frame and crops to fill; add_picture works', async () => {
    const { background, image, pictures: r } = await S.at3Layout();
    const base = /** @type {Buffer} */ (background.out);
    const again = await S.editDeck(base, [{ op: 'add_picture', slides: '2', image, box: { x: 70, y: 70, w: 20, h: 20 } }]);
    assert.deepEqual(again.changes.added, [], 'no new media part');
    assertPackageDiff(base, again.out, { touched: ['ppt/slides/slide2.xml'], spans: again.spans });

    assert.equal(r.result.ok, true, JSON.stringify(r.result.errors));
    assert.deepEqual(r.changes.added, ['ppt/media/image1.png']);
    await assertPackageConsistent(r.out, base);
    assertPackageDiff(base, r.out, { touched: ['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/slides/_rels/slide2.xml.rels'], added: ['ppt/media/image1.png'], spans: r.spans });
    const xml = partText(r.out, 'ppt/slides/slide2.xml');
    const chip = xml.slice(xml.indexOf('name="Chip"'), xml.indexOf('</p:pic>', xml.indexOf('name="Chip"')));
    assert.ok(chip.includes('<a:srcRect l="12500" r="12500"/>'), chip);
    assert.ok(chip.includes('<a:off x="0" y="250000"/><a:ext cx="1000000" cy="750000"/>'), 'the frame stays');
    const deck = await deckOf(r.out);
    assert.equal(deck.slides[1].shapes.find((s) => s.id === '7').picture.media, 'ppt/media/image1.png');
    const added = deck.slides[0].shapes.at(-1);
    assert.equal(added.kind, 'picture');
    assert.equal(added.picture.media, 'ppt/media/image1.jpeg');
    assert.deepEqual(added.box.map((v) => Math.round(v * 1000) / 10), [60, 60, 30, 30], 'a 16:9 picture fills a 16:9 box');
    assert.equal(new Set(deck.slides[0].shapes.map((s) => s.id)).size, deck.slides[0].shapes.length, 'ids stay unique');
});

test('a background picture of other proportions than the slide is cropped to fill it, centred', async () => {
    const before = await layoutDeck();
    const r = await S.editDeck(before, [{ op: 'set_background', slides: '2', image: await S.testImage({ width: 64, height: 48 }) }]);
    assert.ok(partText(r.out, 'ppt/slides/slide2.xml').includes('<a:blip r:embed="rId1"/><a:srcRect t="12500" b="12500"/><a:stretch><a:fillRect/></a:stretch>'), partText(r.out, 'ppt/slides/slide2.xml').slice(0, 700));
});

test('a colour behind a full-slide picture on the slide is refused with what to pass instead; nothing is stored', async () => {
    const before = await layoutDeck();
    const r = await S.editDeck(before, [{ op: 'set_background', slides: '1-4', fill: '#FFFFFF' }]);
    assert.equal(r.out, null);
    assert.ok(r.result.errors[0].message.includes('s4: the background of slide 4 is the full-slide picture s4/2, which would cover a new colour. Pass "image" to replace that picture'), r.result.errors[0].message);
});

test('a full-slide picture on the master: refused with what it hides, or the master\'s shapes hidden on the slide', async () => {
    const before = await deckPptx({
        master: { media: { rIdBg: 'wall.png' }, shapes: [pic({ id: 2, name: 'Wall', rId: 'rIdBg', box: [0, 0, SLIDE_W, SLIDE_H] }), sp({ id: 3, name: 'Brand', box: [100000, 100000, 2000000, 300000], text: 'Acme' })] },
        layouts: [{ name: 'Plain', shapes: [] }],
        slides: [{ shapes: [sp({ id: 2, name: 'Title', box: [500000, 500000, 8000000, 1000000], text: 'Hallo' })] }],
    });
    const image = await S.testImage({ color: '#FAFAFA' });
    const refused = await S.editDeck(before, [{ op: 'set_background', image }]);
    assert.equal(refused.out, null);
    const message = refused.result.errors[0].message;
    assert.ok(message.includes('the background of these slides is the master picture wall.png on the master, drawn above any slide background'), message);
    assert.ok(message.includes('Pass "hideMasterShapes": true') && message.includes('that also hides: a picture, "Acme"'), message);
    const r = await S.editDeck(before, [{ op: 'set_background', image, hideMasterShapes: true }]);
    assertPackageDiff(before, r.out, { touched: ['ppt/slides/slide1.xml', 'ppt/slides/_rels/slide1.xml.rels', '[Content_Types].xml'], added: ['ppt/media/image1.jpeg'], spans: r.spans });
    assert.ok(partText(r.out, 'ppt/slides/slide1.xml').includes(' showMasterSp="0">'));
    const bg = (await deckOf(r.out)).slides[0].background;
    assert.equal(bg.cover, undefined, 'nothing covers the new background any more');
    assert.equal(bg.fill.from, 'slide');
});

test('replace_picture on something that is not a picture, and an image the tool layer did not resolve, are refused', async () => {
    const before = await layoutDeck();
    const notPicture = await S.editDeck(before, [{ op: 'replace_picture', refs: ['s2/2'], image: await S.testImage() }]);
    assert.ok(notPicture.result.errors[0].message.includes('s2/2 is a title, not a picture'), notPicture.result.errors[0].message);
    const unresolved = await S.editDeck(before, [{ op: 'set_background', image: 'asset:img_1' }]);
    assert.ok(unresolved.result.errors[0].message.includes('the image "asset:img_1" was not resolved to a picture'), unresolved.result.errors[0].message);
});

test('a whole-slide ref ("s2/bg", as a selection names a slide) or a target object names the slides of a slide operation, never all of them', async () => {
    const before = await layoutDeck();
    const bySelection = await S.editDeck(before, [{ op: 'set_background', refs: ['s2/bg'], fill: '#FFFFFF' }]);
    assert.equal(bySelection.result.ok, true, JSON.stringify(bySelection.result.errors));
    assertPackageDiff(before, bySelection.out, { touched: ['ppt/slides/slide2.xml'], spans: bySelection.spans });
    assert.deepEqual(bySelection.result.changed, ['s2/bg']);
    const byTarget = await S.editDeck(before, [{ op: 'set_background', target: { slides: '2' }, fill: '#FFFFFF' }]);
    assertPackageDiff(before, byTarget.out, { touched: ['ppt/slides/slide2.xml'], spans: byTarget.spans });
    const shapeRef = await S.editDeck(before, [{ op: 'set_background', refs: ['s2/2'], fill: '#FFFFFF' }]);
    assert.ok(shapeRef.result.errors[0].message.includes('name them with "slides"'), shapeRef.result.errors[0].message);
    const onShapes = await S.editDeck(before, [{ op: 'format_text', refs: ['s2/bg'], bold: true }]);
    assert.ok(onShapes.result.errors[0].message.includes('s2/bg is the whole of slide 2. For its background use set_background {"slides":"2"}'), onShapes.result.errors[0].message);
});
