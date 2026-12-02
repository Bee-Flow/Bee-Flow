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
    assert.strictEqual(keepsAsIs({ format: 'jpeg', bytes: 1000, width: 400, height: 100 }, EMBED_LIMITS.body), false);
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
