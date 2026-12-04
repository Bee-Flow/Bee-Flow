'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const sharp = require('sharp');
const { cropImage } = require('./imageCrop.mts');
const { executeCropImage, viewChatImage, seams } = require('../tools/imageCropTool.mts');

function landscape() {
    return sharp({ create: { width: 120, height: 60, channels: 3, background: '#ff0000' } })
        .composite([{ input: { create: { width: 60, height: 60, channels: 3, background: '#0000ff' } }, left: 60, top: 0 }])
        .png().toBuffer();
}

test('aspect-ratio crops honor the anchor and preserve the original pixels', async () => {
    const { bytes, width, height } = await cropImage(await landscape(), { aspect_ratio: '1:1', anchor: 'right' });
    assert.deepEqual([width, height], [60, 60]);
    const [red, , blue] = await sharp(bytes).raw().toBuffer();
    assert.ok(blue > 245 && red < 10);
});

test('percentage crops use the displayed orientation of camera photos', async () => {
    const rotated = await sharp(await landscape()).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const top = { left: 0, top: 0, width: 100, height: 50 };
    const { bytes, width, height } = await cropImage(rotated, { region: top });
    assert.deepEqual([width, height], [60, 60]);
    const [red, , blue] = await sharp(bytes).raw().toBuffer();
    assert.ok(red > 245 && blue < 10);
});

test('a ratio with a region grows around the region, so no edge of it is cut off', async () => {
    // The left 40% (48x60, red) asked as a square: 60x60 that holds all of it, not 48x48 inside it.
    const { bytes, width, height, mimeType } = await cropImage(await landscape(), { region: { left: 0, top: 0, width: 40, height: 100 }, aspect_ratio: '1:1' });
    assert.deepEqual([width, height], [60, 60]);
    assert.equal(mimeType, 'image/png', 'a PNG stays a PNG');
    const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    const right = 59 * info.channels;
    assert.ok(data[right] > 245, 'the full region is in');
});

test('an out-of-bounds rectangle and non-raster input are refused', async () => {
    await assert.rejects(cropImage(await landscape(), { region: { left: 80, top: 0, width: 30, height: 80 } }), /fit within/);
    await assert.rejects(cropImage(Buffer.from('<svg></svg>'), { aspect_ratio: '1:1' }), /supported raster/);
});

test('chat can crop a single attachment in one call and display a reusable result', async (t) => {
    const saved = [];
    const shown = [];
    t.mock.method(seams, 'storeImage', () => async (image, owner) => {
        saved.push({ image, owner });
        return { ref: 'asset:img_abcd', imageUrl: '/image.webp' };
    });
    const data = (await landscape()).toString('base64');
    const result = await executeCropImage({ aspect_ratio: '1:1' }, (event, payload) => shown.push({ event, payload }), {
        userId: 'owner', conversationId: 'chat', attachments: [{ name: 'Landscape.png', type: 'image/png', content: `data:image/png;base64,${data}` }],
    });
    assert.equal(result.ref, 'asset:img_abcd');
    assert.equal(result.filename, 'landscape-cropped.png');
    assert.equal(shown[0].payload.filename, result.filename);
    assert.deepEqual([result.width, result.height], [60, 60]);
    assert.equal(shown[0].event, 'image');
    assert.equal(shown[0].payload.data, saved[0].image.imageBase64);
    assert.deepEqual(saved[0].owner, { userId: 'owner', orgId: null, conversationId: 'chat', incognito: false, privateOnly: true, filename: 'landscape-cropped.png' });
});

test('chat does not stream someone else’s asset or read saved images in incognito', async (t) => {
    const lookups = [];
    t.mock.method(seams, 'assets', () => ({
        get: async (id, userId) => {
            lookups.push({ id, userId });
            return { storageKey: 'users/someone-else/images/photo.png' };
        },
    }));
    const forbidden = () => assert.fail('Unexpected image stream');
    t.mock.method(seams, 'storage', forbidden);
    const args = { image: 'asset:img_abcd', aspect_ratio: '1:1' };
    assert.match((await executeCropImage(args, forbidden, { userId: 'owner' })).error, /unavailable/);
    assert.match((await executeCropImage(args, forbidden, { userId: 'owner', incognito: true })).error, /unavailable/);
    assert.deepEqual(lookups, [{ id: 'img_abcd', userId: 'owner' }]);
});


test('chat lets the model open a stored source and automatically inspect the crop', async (t) => {
    const source = await landscape();
    t.mock.method(seams, 'assets', () => ({
        get: async (id, userId) => {
            assert.equal(id, 'img_abcd');
            assert.equal(userId, 'owner');
            return { storageKey: 'users/owner/images/nonce--cosmic-horse.png', mimeType: 'image/png' };
        },
    }));
    t.mock.method(seams, 'storage', () => ({ streamFile: async () => ({ stream: Readable.from([source]) }) }));
    t.mock.method(seams, 'storeImage', () => async () => ({ ref: 'asset:img_1234', imageUrl: '/image.webp' }));
    const inspected = [];
    const caller = { userId: 'owner', onViewImage: (part, label) => inspected.push({ part, label }) };
    const seen = await viewChatImage({ name: 'asset:img_abcd' }, caller);
    assert.deepEqual([seen.shown, seen.filename], [true, 'cosmic-horse.png']);

    const crop = require('../tools/builtinToolFamilies').BUILTIN_TOOL_FAMILIES.find((family) => family.name === 'crop_image');
    const result = await crop.execute('crop_image', { image: 'asset:img_abcd', aspect_ratio: '3:1' }, caller);
    assert.deepEqual([result.width, result.height, result.filename], [120, 40, 'cosmic-horse-cropped.png']);
    assert.match(result.visualReview, /Inspect every new image/);
    assert.deepEqual(inspected.map(({ label }) => label), ['cosmic-horse.png', 'New output to inspect: cosmic-horse-cropped.png']);
    assert.ok(inspected.every(({ part }) => part.image_url.url.startsWith('data:image/jpeg;base64,')));
});
