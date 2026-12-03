'use strict';

/**
 * A picture fitted for print: as wide as it is printed at 300 dpi and no wider, never enlarged, upright, sRGB without
 * metadata; a photo as high-quality JPEG close to a straight resize, a graphic without loss, the original when nothing
 * is gained, an SVG untouched, and a clear reason when it cannot be made small enough.
 *
 * Run: cd server && node --test core/documents/pictures/fitPicture.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { fitPicture } = require('./fitPicture.mts');
const { photoPng, logoPng } = require('../../../testUtils/pictureFixtures');

/** Mean absolute difference per channel of two pictures of the same size. */
async function meanDiff(a, b) {
    const ra = await sharp(a).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const rb = await sharp(b).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([ra.info.width, ra.info.height], [rb.info.width, rb.info.height]);
    let sum = 0;
    for (let i = 0; i < ra.data.length; i += 1) sum += Math.abs(ra.data[i] - rb.data[i]);
    return sum / ra.data.length;
}

const UNLIMITED = Infinity;

test('a large photo is made as wide as it prints and becomes JPEG close to a straight resize', async () => {
    const input = await photoPng(3000, 2000);
    const out = await fitPicture(input, 'image/png', { widthPx: 685, maxBytes: UNLIMITED });
    assert.equal(out.mime, 'image/jpeg');
    assert.equal(out.kind, 'photo');
    assert.equal(out.width, 685);
    assert.equal(out.height, 457);
    assert.ok(out.bytes.length < input.length / 20, `${out.bytes.length} bytes from ${input.length}`);
    const straight = await sharp(input).resize({ width: 685 }).png().toBuffer();
    const diff = await meanDiff(out.bytes, straight);
    assert.ok(diff < 2.5, `mean difference ${diff.toFixed(2)} per channel`);
});

test('a picture is never enlarged', async () => {
    const input = await photoPng(500, 300);
    const out = await fitPicture(input, 'image/png', { widthPx: 2102, maxBytes: UNLIMITED });
    assert.equal(out.width, 500);
    assert.equal(out.height, 300);
});

test('a graphic stays lossless and keeps its transparency', async () => {
    const input = await logoPng(1600, 600);
    const out = await fitPicture(input, 'image/png', { widthPx: 800, maxBytes: UNLIMITED });
    assert.equal(out.kind, 'graphic');
    assert.ok(out.mime === 'image/png' || out.mime === 'image/webp', out.mime);
    assert.equal(out.width, 800);
    const meta = await sharp(out.bytes).metadata();
    assert.equal(meta.hasAlpha, true);
    const straight = await sharp(input).resize({ width: 800 }).png().toBuffer();
    assert.ok(await meanDiff(out.bytes, straight) < 0.5, 'no visible loss');
});

test('a picture fitted before, or a clean JPEG that needs no resizing, stays exactly as it was', async () => {
    const fitted = await fitPicture(await photoPng(1600, 1000), 'image/png', { widthPx: 685, maxBytes: UNLIMITED });
    const again = await fitPicture(fitted.bytes, fitted.mime, { widthPx: 685, maxBytes: UNLIMITED });
    assert.equal(again.kept, true);
    assert.equal(again.bytes, fitted.bytes);
});

test('a small clean picture that would not get smaller stays exactly as it was', async () => {
    const input = await sharp(await photoPng(300, 200)).jpeg({ quality: 70 }).toBuffer();
    const out = await fitPicture(input, 'image/jpeg', { widthPx: 1200, maxBytes: UNLIMITED });
    assert.equal(out.kept, true);
    assert.equal(out.bytes, input);
});

test('a photo taken on its side is turned upright and its camera data is left out', async () => {
    const input = await sharp(await photoPng(800, 400)).jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toBuffer();
    assert.equal((await sharp(input).metadata()).orientation, 6);
    const out = await fitPicture(input, 'image/jpeg', { widthPx: 2000, maxBytes: UNLIMITED });
    const meta = await sharp(out.bytes).metadata();
    assert.equal(out.kept, false);
    assert.deepEqual([meta.width, meta.height], [400, 800]);
    assert.equal(meta.orientation, undefined);
    assert.equal(meta.exif, undefined);
});

test('an SVG is left untouched', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    const out = await fitPicture(svg, 'image/svg+xml', { widthPx: 10, maxBytes: UNLIMITED });
    assert.equal(out.bytes, svg);
    assert.equal(out.kind, 'vector');
});

test('a byte limit steps the photo down until it fits, and says so when it cannot', async () => {
    const input = await photoPng(2400, 1600);
    const fitted = await fitPicture(input, 'image/png', { widthPx: 2400, maxBytes: 150 * 1024 });
    assert.ok(fitted.bytes.length <= 150 * 1024, `${fitted.bytes.length}`);
    const refused = await fitPicture(input, 'image/png', { widthPx: 2400, maxBytes: 2 * 1024 });
    assert.match(refused.error, /still .* after it was made smaller; one picture may be 2 KB/);
});

test('bytes that are no picture give a reason, not an exception', async () => {
    const out = await fitPicture(Buffer.from('not a picture'), 'image/png', { widthPx: 100, maxBytes: UNLIMITED });
    assert.match(out.error, /cannot be read/);
});
