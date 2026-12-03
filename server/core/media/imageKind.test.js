// @typecheck
/**
 * What kind of picture a bitmap is (./imageKind.mts), on pictures drawn here.
 *
 * Run: cd server && node --test core/media/imageKind.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { classifyPixels, looksLikeSignature, nearSignatureLabel } = require('./imageKind.mts');
const { logoPng, signaturePng, photoPng } = require('../../testUtils/pagePictureFixtures.mts');

/** @param {Buffer} png */
async function rgba(png) {
    const sharp = require('sharp');
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return classifyPixels(data, info.width, info.height);
}

test('a logo, a photo and a signature', async () => {
    const logo = await rgba(logoPng());
    assert.strictEqual(logo.likely, 'logo');
    assert.strictEqual(logo.hasAlpha, true);
    assert.strictEqual(looksLikeSignature(logo, false), false);
    const photo = await rgba(photoPng());
    assert.strictEqual(photo.likely, 'photo');
    assert.strictEqual(looksLikeSignature(photo, true), false, 'a photo next to a signature label is still a photo');
    const sig = await rgba(signaturePng());
    assert.strictEqual(sig.signatureInk, true);
    assert.strictEqual(looksLikeSignature(sig, false), true, 'thin strokes with little ink, even without a label');
    assert.strictEqual(looksLikeSignature(sig, true), true);
});

test('signature labels in the languages served', () => {
    assert.strictEqual(nearSignatureLabel(['Handtekening:']), true);
    assert.strictEqual(nearSignatureLabel(['Paraaf']), true);
    assert.strictEqual(nearSignatureLabel(['Signature of the client']), true);
    assert.strictEqual(nearSignatureLabel(['Unterschrift']), true);
    assert.strictEqual(nearSignatureLabel(['Total', 'VAT']), false);
});
