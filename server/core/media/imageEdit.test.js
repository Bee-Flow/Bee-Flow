'use strict';
/**
 * core/media/imageEdit.mts: local picture edits with sharp on generated fixtures. The result keeps the
 * source's format (a PNG stays a PNG, transparency included), a crop keeps exactly the asked area at its
 * own pixels (no scaling), and every operation of one call applies in order.
 *
 * Run: cd server && node --test core/media/imageEdit.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { editImage, ImageEditError } = require('./imageEdit.mts');
const { rasterFormat } = require('../../utils/rasterFormat.mts');

/** 200x100: left half red, right half blue, on a transparent 10 px border at the bottom. */
async function logo(format = 'png') {
    const base = sharp({ create: { width: 200, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([
            { input: { create: { width: 100, height: 90, channels: 4, background: '#ff0000' } }, left: 0, top: 0 },
            { input: { create: { width: 100, height: 90, channels: 4, background: '#0000ff' } }, left: 100, top: 0 },
        ]);
    return format === 'jpeg' ? base.flatten({ background: '#ffffff' }).jpeg().toBuffer() : base.png().toBuffer();
}

/** The RGBA of one pixel. @param {Buffer} bytes @param {number} x @param {number} y */
async function pixel(bytes, x, y) {
    const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const at = (y * info.width + x) * 4;
    return [...data.subarray(at, at + 4)];
}

test('grayscale: every pixel grey, a PNG stays a PNG with its transparency, the size unchanged', async () => {
    const out = await editImage(await logo(), [{ op: 'grayscale' }]);
    assert.equal(out.format, 'png');
    assert.equal(rasterFormat(out.bytes), 'png');
    assert.deepEqual([out.width, out.height], [200, 100]);
    const [r, g, b] = await pixel(out.bytes, 10, 10);
    assert.ok(r === g && g === b, `grey: ${r},${g},${b}`);
    assert.equal((await pixel(out.bytes, 10, 95))[3], 0, 'the transparent border stays transparent');
    assert.deepEqual(out.applied.map((a) => a.op), ['grayscale']);
});

test('black_and_white: only black and white pixels; a JPEG stays a JPEG', async () => {
    const out = await editImage(await logo('jpeg'), [{ op: 'black_and_white' }]);
    assert.equal(out.format, 'jpeg');
    assert.equal(rasterFormat(out.bytes), 'jpeg');
    const [r] = await pixel(out.bytes, 50, 50);
    const [w] = await pixel(out.bytes, 50, 97);
    assert.ok(r < 30, `red becomes black: ${r}`);
    assert.ok(w > 225, `white stays white: ${w}`);
});

test('crop: exactly the asked rectangle at its own pixels, no scaling', async () => {
    const out = await editImage(await logo(), [{ op: 'crop', region: { left: 25, top: 0, width: 50, height: 90 } }]);
    assert.deepEqual([out.width, out.height], [100, 90]);
    assert.deepEqual((await pixel(out.bytes, 0, 0)).slice(0, 3), [255, 0, 0], 'starts at x=50 (red)');
    assert.deepEqual((await pixel(out.bytes, 99, 89)).slice(0, 3), [0, 0, 255], 'ends at x=149 (blue)');
    assert.equal(out.format, 'png');
});

test('crop with a ratio around a region grows the area to the ratio: the whole region stays in', async () => {
    // A region 60 px wide and 80 px high, asked as a square: 80x80 around it, not 60x60 inside it.
    const out = await editImage(await logo(), [{ op: 'crop', region: { left: 35, top: 10, width: 30, height: 80 }, aspect_ratio: '1:1' }]);
    assert.deepEqual([out.width, out.height], [80, 80]);
    assert.deepEqual((await pixel(out.bytes, 0, 40)).slice(0, 3), [255, 0, 0], 'the red left of the region is in');
    assert.deepEqual((await pixel(out.bytes, 79, 40)).slice(0, 3), [0, 0, 255], 'the blue right of the region is in');
});

test('rotate, flip, resize and adjust apply in order', async () => {
    const out = await editImage(await logo(), [
        { op: 'rotate', degrees: 90 },
        { op: 'flip', direction: 'vertical' },
        { op: 'resize', width: 50 },
        { op: 'adjust', brightness: 10, contrast: 10 },
    ]);
    assert.deepEqual([out.width, out.height], [50, 100]);
    assert.deepEqual(out.applied.map((a) => a.op), ['rotate', 'flip', 'resize', 'adjust']);
});

test('replace_color: the red becomes green, the blue and the transparency stay', async () => {
    const out = await editImage(await logo(), [{ op: 'replace_color', from: '#ff0000', to: '#00ff00' }]);
    assert.deepEqual(await pixel(out.bytes, 10, 10), [0, 255, 0, 255]);
    assert.deepEqual(await pixel(out.bytes, 150, 10), [0, 0, 255, 255]);
    assert.equal((await pixel(out.bytes, 10, 95))[3], 0);
});

test('an unknown operation, a bad argument or a non-picture is refused with a sentence', async () => {
    await assert.rejects(editImage(await logo(), [{ op: 'remove_text' }]), (e) => e instanceof ImageEditError && /crop, grayscale/.test(e.message));
    await assert.rejects(editImage(await logo(), [{ op: 'rotate', degrees: 45 }]), /90, 180 or 270/);
    await assert.rejects(editImage(await logo(), [{ op: 'replace_color', from: 'red', to: '#00ff00' }]), /#rrggbb/);
    await assert.rejects(editImage(Buffer.from('<svg></svg>'), [{ op: 'grayscale' }]), /supported/);
});
