'use strict';
/**
 * core/media/exifFacts.mts: what an image says about itself, read from pictures built in the
 * test, and a reader that holds up against truncated and hostile EXIF blocks.
 *
 * Run: cd server && node --test core/media/exifFacts.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { parseExif, readImageFacts } = require('./exifFacts.mts');
const M = require('../../testUtils/mediaFixtures');

test('a JPEG with EXIF, XMP and a position: camera, artist, date, size; the position is only reported as present', async () => {
    const facts = await readImageFacts(await M.jpegWithExif());
    assert.deepEqual(
        { format: facts.format, width: facts.width, height: facts.height, hasExif: facts.hasExif, hasXmp: facts.hasXmp, hasIptc: facts.hasIptc },
        { format: 'jpeg', width: 40, height: 30, hasExif: true, hasXmp: true, hasIptc: false },
    );
    assert.deepEqual([facts.make, facts.model, facts.software, facts.artist, facts.capturedAt], ['ExampleCam', 'EX-1', 'Editor 1.0', 'Ada Example', '2026-01-05T10:20:30']);
    assert.deepEqual(facts.gps, { present: true });
});

test('coordinates are given only when asked for, as decimal degrees', async () => {
    const facts = await readImageFacts(await M.jpegWithExif(), { coordinates: true });
    assert.equal(facts.gps.present, true);
    assert.ok(Math.abs(facts.gps.latitude - 52.375) < 1e-9);
    assert.ok(Math.abs(facts.gps.longitude - 4.883333333) < 1e-6);
});

test('a picture without metadata reports none of it', async () => {
    const facts = await readImageFacts(await M.plainJpeg());
    assert.deepEqual([facts.hasExif, facts.hasXmp, facts.hasIptc, facts.gps.present, facts.make], [false, false, false, false, undefined]);
});

test('a rotation flag is read', async () => {
    assert.equal((await readImageFacts(await M.jpegWithExif({ orientation: 6 }))).orientation, 6);
});

test('PNG chunks (EXIF, XMP, text notes) and a TIFF directory are read', async () => {
    const png = await readImageFacts(await M.pngWithMetadata());
    assert.deepEqual([png.format, png.hasExif, png.hasXmp, png.hasTextNotes, png.make, png.artist], ['png', true, true, true, 'ExampleCam', 'Ada Example']);
    const tiff = await readImageFacts(M.tiffWithMetadata(), { coordinates: true });
    assert.deepEqual([tiff.format, tiff.hasExif, tiff.make, tiff.artist, tiff.software, tiff.gps.present, tiff.gps.latitude], ['tiff', true, 'ExampleCam', 'Ada Example', 'Editor 1.0', true, 52.375]);
});

test('bytes that are no image give null, a truncated picture does not throw', async () => {
    assert.equal(await readImageFacts(Buffer.from('not an image')), null);
    assert.equal(await readImageFacts(Buffer.alloc(0)), null);
    const jpeg = await M.jpegWithExif();
    for (const cut of [2, 20, 100, jpeg.length - 40]) {
        const facts = await readImageFacts(jpeg.subarray(0, cut));
        assert.ok(facts === null || typeof facts.format === 'string');
    }
});

async function exifBlock() {
    const { exif } = await sharp(await M.jpegWithExif()).metadata();
    return exif;
}

test('a truncated EXIF block gives fewer facts and never throws', async () => {
    const block = await exifBlock();
    assert.equal(parseExif(block, { coordinates: true }).make, 'ExampleCam');
    for (let cut = 0; cut < block.length; cut += 1) {
        const facts = parseExif(block.subarray(0, cut), { coordinates: true });
        assert.equal(typeof facts.gps.present, 'boolean');
    }
});

test('hostile EXIF blocks: offsets out of range, endless counts, a directory that points at itself', () => {
    const header = (order) => Buffer.from(order === 'II' ? [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0] : [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8]);
    const entryLE = (tag, type, count, value) => { const e = Buffer.alloc(12); e.writeUInt16LE(tag, 0); e.writeUInt16LE(type, 2); e.writeUInt32LE(count, 4); e.writeUInt32LE(value, 8); return e; };
    const dir = (entries) => { const n = Buffer.alloc(2); n.writeUInt16LE(entries.length, 0); return Buffer.concat([n, ...entries, Buffer.alloc(4)]); };
    const hostile = [
        Buffer.concat([header('II'), dir([entryLE(0x010f, 2, 0xffffffff, 0xfffffff0)])]),
        Buffer.concat([header('II'), dir([entryLE(0x8825, 4, 1, 8), entryLE(0x8769, 4, 1, 8)])]),
        Buffer.concat([header('II'), Buffer.from([0xff, 0xff]), Buffer.alloc(30, 0x41)]),
        Buffer.concat([header('II'), dir([entryLE(0x8825, 4, 1, 0xffffffff)])]),
        Buffer.concat([header('MM'), Buffer.alloc(64, 0xff)]),
        Buffer.alloc(3),
        Buffer.from('Exif\0\0'),
        Buffer.alloc(4096, 0x49),
    ];
    for (const block of hostile) {
        const facts = parseExif(block, { coordinates: true });
        assert.equal(typeof facts.gps.present, 'boolean');
    }
});
