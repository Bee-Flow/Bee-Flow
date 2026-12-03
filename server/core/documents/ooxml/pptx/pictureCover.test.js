'use strict';
/**
 * What a picture edit tells the model about the text it lands on (./editReview.mts, ./contrast.mts):
 *   - a logo set as the background of a slide sits behind the text (the slide background, no shape), and dark text
 *     on its dark-and-light parts is named although the picture's mean colour would pass;
 *   - a picture added in front of the text names which text it now lies over and how much of it; added at the back,
 *     or as the background, it covers nothing.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/pictureCover.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { layoutDeck } = require('../../../../testUtils/ooxmlPptxFixtures');
const { partText } = require('../../../../testUtils/ooxmlPackageDiff');
const S = require('../../../../testUtils/pptxFormatScenarios');

/** A logo-like picture: dark blue and white in narrow stripes (its mean is a light blue). */
async function stripes() {
    const width = 64;
    const height = 36;
    const px = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const dark = Math.floor(x / 4) % 2 === 0;
            px.set(dark ? [11, 37, 90] : [255, 255, 255], (y * width + x) * 3);
        }
    }
    const bytes = await sharp(px, { raw: { width, height, channels: 3 } }).png().toBuffer();
    const raw = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return {
        bytes, contentType: 'image/png', widthPx: width, heightPx: height, name: 'logo.png',
        sha256: createHash('sha256').update(bytes).digest('hex'),
        sample: { width: raw.info.width, height: raw.info.height, rgba: new Uint8Array(raw.data) },
    };
}

test('a logo as background: behind the text (the slide background), and dark text on its busy parts is named', async () => {
    const r = await S.editDeck(await layoutDeck(), [{ op: 'set_background', slides: '1', image: await stripes() }]);
    assert.equal(r.result.ok, true, JSON.stringify(r.result.errors));
    const slide = partText(r.out, 'ppt/slides/slide1.xml');
    assert.ok(slide.includes('<p:cSld><p:bg><p:bgPr><a:blipFill>'), 'the slide background, painted before every shape');
    assert.equal(slide.split('<p:pic>').length - 1, 0, 'no picture shape was added');
    const busy = r.result.issues.filter((w) => w.kind === 'contrast');
    assert.deepEqual(busy.map((w) => w.ref).sort(), ['s1/2', 's1/3'], 's1/4 has a fill of its own');
    assert.match(busy.find((w) => w.ref === 's1/3').detail, /^text #000000 on a busy picture: \d+% of its box below 3:1$/);
    assert.equal(r.result.issues.filter((w) => w.kind === 'overlap').length, 0, 'a background covers nothing');
});

test('a picture added in front of the text says which text it lies over; at the back it covers nothing', async () => {
    const image = await S.testImage({ width: 64, height: 36 });
    const front = await S.editDeck(await layoutDeck(), [{ op: 'add_picture', slides: '1', image, box: { x: 0, y: 0, w: 100, h: 100 } }]);
    assert.equal(front.result.ok, true, JSON.stringify(front.result.errors));
    const over = front.result.issues.filter((w) => w.kind === 'overlap');
    const picture = front.result.applied[0].refs[0];
    assert.deepEqual(over.map((w) => w.ref), ['s1/2', 's1/3', 's1/4']);
    assert.equal(over[0].detail, `the picture ${picture} lies over 100% of the text of s1/2 (title); move it, send it to the back or use set_background.`);
    const back = await S.editDeck(await layoutDeck(), [{ op: 'add_picture', slides: '1', image, box: { x: 0, y: 0, w: 100, h: 100 }, z: 'back' }]);
    assert.equal(back.result.issues.filter((w) => w.kind === 'overlap').length, 0);
});
