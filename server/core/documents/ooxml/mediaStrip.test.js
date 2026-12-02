'use strict';
/**
 * core/documents/ooxml/mediaStrip.mts: metadata taken out of JPEG, PNG and TIFF pictures with the
 * pixels unchanged.
 *
 * Run: cd server && node --test core/documents/ooxml/mediaStrip.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { stripImageMetadata } = require('./mediaStrip.mts');
const { readImageFacts } = require('../../media/exifFacts.mts');
const M = require('../../../testUtils/mediaFixtures');

async function pixels(bytes) {
    const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height, channels: info.channels };
}

async function assertStripped(original, expectedRemoved, { rotationBlock = false } = {}) {
    const result = await stripImageMetadata(original);
    assert.equal(result.status, 'stripped');
    assert.deepEqual([...result.removed].sort(), [...expectedRemoved].sort());
    assert.deepEqual(await pixels(result.bytes), await pixels(original), 'the pixels and the size are the same');
    const facts = await readImageFacts(result.bytes, { coordinates: true });
    assert.deepEqual([facts.hasExif, facts.hasXmp, facts.hasIptc, facts.gps.present, facts.make, facts.artist], [rotationBlock, false, false, false, undefined, undefined]);
    return result.bytes;
}

test('JPEG: EXIF with the camera and position, XMP and a comment go; the picture decodes to the same pixels', async () => {
    const original = await M.jpegWithExif({ comment: 'taken by Ada' });
    const bytes = await assertStripped(original, ['EXIF', 'XMP', 'comment']);
    assert.ok(bytes.length < original.length);
    assert.equal(bytes.includes(Buffer.from('Ada')), false);
});

test('JPEG: a rotation flag survives as a minimal EXIF block, so the picture is not shown turned', async () => {
    const bytes = await assertStripped(await M.jpegWithExif({ orientation: 6 }), ['EXIF', 'XMP'], { rotationBlock: true });
    const facts = await readImageFacts(bytes);
    assert.equal(facts.orientation, 6);
    assert.equal(facts.make, undefined);
});

test('PNG: EXIF, XMP, text notes go; the picture decodes to the same pixels', async () => {
    const original = await M.pngWithMetadata();
    const bytes = await assertStripped(original, ['EXIF', 'text notes', 'XMP and text notes']);
    assert.equal(bytes.includes(Buffer.from('Ada Example')), false);
});

test('TIFF: the directory entries go; the picture decodes to the same pixels', async () => {
    await assertStripped(M.tiffWithMetadata(), ['EXIF']);
});

test('a picture with nothing to remove is reported clean and not rewritten', async () => {
    assert.deepEqual(await stripImageMetadata(await M.plainJpeg()), { status: 'clean' });
    assert.deepEqual(await stripImageMetadata(await M.plainPng()), { status: 'clean' });
});

test('vector and unknown formats are never touched; malformed pictures are skipped, not repaired', async () => {
    const svg = await stripImageMetadata(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><metadata>Ada</metadata></svg>'));
    assert.equal(svg.status, 'skipped');
    assert.equal((await stripImageMetadata(Buffer.from('GIF89a......'))).status, 'skipped');
    const jpeg = await M.jpegWithExif();
    for (const cut of [3, 30, 200]) assert.equal((await stripImageMetadata(jpeg.subarray(0, cut))).status, 'skipped');
    const png = await M.pngWithMetadata();
    assert.equal((await stripImageMetadata(png.subarray(0, png.length - 30))).status, 'skipped');
    const broken = Buffer.from(jpeg);
    broken.writeUInt16BE(0xfffe, 4);
    assert.equal((await stripImageMetadata(broken)).status, 'skipped');
});
