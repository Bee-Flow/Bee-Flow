/**
 * integrations/officeFileImages.mts: one rule for a picture put into a Word, Excel or PowerPoint file.
 * A logo (transparency or few colours) stays PNG and pixel-exact; a photo that came as PNG stays PNG
 * when it fits the caps and becomes JPEG only when it does not; a photo that came as JPEG stays JPEG.
 *
 * Run: cd server && node --test integrations/officeFileImages.test.js
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { prepareOfficeImage, officeImageKind } = require('./officeFileImages.mts');
const { officeFormatLimits } = require('../core/documents/ooxml/limits.mts');

const caps = (over = {}) => ({ ...officeFormatLimits(), ...over });

/** A photo-like picture: random pixels, which no lossless format makes small. */
function noise(width, height) {
    return sharp(require('node:crypto').randomBytes(width * height * 3), { raw: { width, height, channels: 3 } });
}

/** A two-colour logo with hard edges, no transparency. */
function logo(width, height) {
    const raw = Buffer.alloc(width * height * 3, 255);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if ((x >> 3) % 2 === (y >> 3) % 2) raw.set([29, 58, 138], (y * width + x) * 3);
    return sharp(raw, { raw: { width, height, channels: 3 } });
}

const rawOf = async (bytes) => (await sharp(Buffer.from(bytes)).removeAlpha().raw().toBuffer());

test('the rule: transparency or few colours is PNG; a lossless photo PNG if it fits; a lossy photo JPEG', () => {
    assert.equal(officeImageKind({ hasAlpha: true, colours: 5000, format: 'jpeg' }), 'png');
    assert.equal(officeImageKind({ hasAlpha: false, colours: 12, format: 'jpeg' }), 'png');
    assert.equal(officeImageKind({ hasAlpha: false, colours: 5000, format: 'png' }), 'png-if-it-fits');
    assert.equal(officeImageKind({ hasAlpha: false, colours: 5000, format: 'gif' }), 'png-if-it-fits');
    assert.equal(officeImageKind({ hasAlpha: false, colours: 5000, format: 'jpeg' }), 'jpeg');
    assert.equal(officeImageKind({ hasAlpha: false, colours: 5000, format: 'webp' }), 'jpeg');
});

test('a logo PNG stays PNG and pixel-exact; with transparency too', async () => {
    const png = await logo(240, 80).png().toBuffer();
    const out = await prepareOfficeImage({ bytes: png, filename: 'logo.png', mimeType: 'image/png' }, caps());
    assert.deepEqual([out.contentType, out.name, out.widthPx, out.heightPx], ['image/png', 'logo.png', 240, 80]);
    assert.ok((await rawOf(out.bytes)).equals(await rawOf(png)), 'every pixel as it was');
    const clear = await sharp({ create: { width: 50, height: 50, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();
    assert.equal((await prepareOfficeImage({ bytes: clear, filename: 'mark.png', mimeType: 'image/png' }, caps())).contentType, 'image/png');
});

test('a photo PNG that fits stays PNG; one too large for the byte cap becomes JPEG', async () => {
    const small = await noise(120, 80).png().toBuffer();
    const kept = await prepareOfficeImage({ bytes: small, filename: 'photo.png', mimeType: 'image/png' }, caps());
    assert.deepEqual([kept.contentType, kept.widthPx], ['image/png', 120]);
    const large = await noise(900, 600).png().toBuffer();
    const shrunk = await prepareOfficeImage({ bytes: large, filename: 'photo.png', mimeType: 'image/png' }, caps({ imageMaxBytes: 400_000 }));
    assert.equal(shrunk.contentType, 'image/jpeg');
    assert.equal(shrunk.name, 'photo.jpeg');
    assert.ok(shrunk.bytes.length <= 400_000);
});

test('a photo that came as JPEG or WebP is JPEG, the long edge capped, metadata gone', async () => {
    const webp = await noise(800, 400).withMetadata({ exif: { IFD0: { Artist: 'Someone' } } }).webp().toBuffer();
    const out = await prepareOfficeImage({ bytes: webp, filename: 'photo.webp', mimeType: 'image/webp' }, caps({ imageMaxLongEdge: 200 }));
    assert.deepEqual([out.contentType, out.widthPx, out.heightPx, out.name], ['image/jpeg', 200, 100, 'photo.jpeg']);
    assert.equal((await sharp(Buffer.from(out.bytes)).metadata()).exif, undefined);
});
