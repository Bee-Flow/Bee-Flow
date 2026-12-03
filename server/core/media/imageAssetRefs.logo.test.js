/**
 * The embed profile of a picture in a document (core/media/imageAssetRefs.mts): a logo (few colours, or
 * transparency) stays sharp: as it is when it fits, lossless otherwise, never JPEG.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');

const { shrinkDataUrl, embedProfileOf, keepsAsIs, EMBED_LIMITS } = require('./imageAssetRefs.mts');

/** A two-colour "logo": a dark bar on white, `alpha` for a transparent background. */
async function logo(width, height, { alpha = false } = {}) {
    const channels = alpha ? 4 : 3;
    const pixels = Buffer.alloc(width * height * channels);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const ink = x > width * 0.1 && x < width * 0.6 && y > height * 0.3 && y < height * 0.7;
            const at = (y * width + x) * channels;
            pixels[at] = ink ? 20 : 255; pixels[at + 1] = ink ? 60 : 255; pixels[at + 2] = ink ? 140 : 255;
            if (alpha) pixels[at + 3] = ink ? 255 : 0;
        }
    }
    return sharp(pixels, { raw: { width, height, channels } }).png().toBuffer();
}

const typeOf = (dataUrl) => dataUrl.slice(5, dataUrl.indexOf(';'));
const bytesOf = (dataUrl) => Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');

test('a picture with transparency or few colours is a graphic; a photo is not', () => {
    assert.strictEqual(embedProfileOf({ hasAlpha: true, colours: 5000, bytes: 1, width: 1, height: 1 }), 'graphic');
    assert.strictEqual(embedProfileOf({ hasAlpha: false, colours: 12, bytes: 1, width: 1, height: 1 }), 'graphic');
    assert.strictEqual(embedProfileOf({ hasAlpha: false, colours: 257, bytes: 1, width: 1, height: 1 }), 'photo');
    assert.strictEqual(keepsAsIs({ format: 'png', bytes: 1000, width: 400, height: 100 }, EMBED_LIMITS.body), true);
    assert.strictEqual(keepsAsIs({ format: 'jpeg', bytes: 1000, width: 400, height: 100 }, EMBED_LIMITS.body), true, 'a JPEG within the limits is not compressed a second time');
    assert.strictEqual(keepsAsIs({ format: 'jpeg', bytes: 1000, width: 400, height: 100, orientation: 6 }, EMBED_LIMITS.body), false, 'unless it must be turned');
    assert.strictEqual(keepsAsIs({ format: 'tiff', bytes: 1000, width: 400, height: 100 }, EMBED_LIMITS.body), false);
    assert.strictEqual(keepsAsIs({ format: 'png', bytes: 1000, width: 4000, height: 100 }, EMBED_LIMITS.body), false);
});

test('a small logo goes in exactly as it is', async () => {
    const png = await logo(400, 120);
    const out = await shrinkDataUrl(`data:image/png;base64,${png.toString('base64')}`, EMBED_LIMITS.body);
    assert.strictEqual(typeOf(out), 'image/png');
    assert.ok(bytesOf(out).equals(png));
});

test('a logo larger than the limit is made smaller without loss, never as JPEG', async () => {
    const png = await logo(3000, 900);
    const out = await shrinkDataUrl(`data:image/png;base64,${png.toString('base64')}`, EMBED_LIMITS.body);
    assert.strictEqual(typeOf(out), 'image/webp');
    const meta = await sharp(bytesOf(out)).metadata();
    assert.ok(meta.width <= EMBED_LIMITS.body.maxDim);
    assert.ok(bytesOf(out).length <= EMBED_LIMITS.body.maxBytes);
});

test('a logo on a transparent background keeps its transparency', async () => {
    const png = await logo(2000, 600, { alpha: true });
    const out = await shrinkDataUrl(`data:image/png;base64,${png.toString('base64')}`, EMBED_LIMITS.body);
    assert.strictEqual(typeOf(out), 'image/webp');
    assert.strictEqual((await sharp(bytesOf(out)).metadata()).hasAlpha, true);
});

/** A logo with a gradient and soft edges, opaque: well over 256 colours, so it counts as a photo. */
async function softLogo(width, height, format = 'png') {
    const pixels = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const d = Math.hypot(x - width * 0.2, y - height / 2) / (height / 2);
            const inside = Math.max(0, Math.min(1, 1.5 - d * 1.5));
            const at = (y * width + x) * 3;
            pixels[at] = Math.round(255 - inside * (255 - 20 - x / 10)); pixels[at + 1] = Math.round(255 - inside * 120); pixels[at + 2] = Math.round(255 - inside * 40 + (x % 5));
        }
    }
    const pipe = sharp(pixels, { raw: { width, height, channels: 3 } });
    return format === 'jpeg' ? pipe.jpeg({ quality: 95 }).toBuffer() : pipe.png().toBuffer();
}

test('an opaque logo with a gradient (many colours) that fits goes in as it is, not as a JPEG', async () => {
    const png = await softLogo(600, 220);
    const out = await shrinkDataUrl(`data:image/png;base64,${png.toString('base64')}`, EMBED_LIMITS.body);
    assert.strictEqual(typeOf(out), 'image/png');
    assert.ok(bytesOf(out).equals(png));
});

test('a JPEG that fits is kept byte for byte', async () => {
    const jpeg = await softLogo(600, 220, 'jpeg');
    const out = await shrinkDataUrl(`data:image/jpeg;base64,${jpeg.toString('base64')}`, EMBED_LIMITS.body);
    assert.strictEqual(typeOf(out), 'image/jpeg');
    assert.ok(bytesOf(out).equals(jpeg));
});

test('a logo with many colours that is too heavy as PNG keeps its pixels, lossless, when that fits', async () => {
    const png = await softLogo(1200, 440);
    const limit = { maxDim: 1400, maxBytes: Math.floor(png.length * 0.8) };
    const out = await shrinkDataUrl(`data:image/png;base64,${png.toString('base64')}`, limit);
    assert.strictEqual(typeOf(out), 'image/webp');
    const meta = await sharp(bytesOf(out)).metadata();
    assert.deepStrictEqual([meta.width, meta.height], [1200, 440], 'native pixels');
    assert.ok(bytesOf(out).length <= limit.maxBytes);
});

test('a photo too heavy for the limit still goes to JPEG, smaller', async () => {
    const noise = require('node:crypto').randomBytes(1400 * 1000 * 3);
    const png = await sharp(noise, { raw: { width: 1400, height: 1000, channels: 3 } }).png().toBuffer();
    const out = await shrinkDataUrl(`data:image/png;base64,${png.toString('base64')}`, EMBED_LIMITS.body);
    assert.strictEqual(typeOf(out), 'image/jpeg');
    assert.ok(bytesOf(out).length <= EMBED_LIMITS.body.maxBytes);
});
