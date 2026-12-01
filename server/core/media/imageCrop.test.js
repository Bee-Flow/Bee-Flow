'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { cropImage } = require('./imageCrop.mts');
const { executeCropImage, seams } = require('../tools/imageCropTool.mts');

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
    assert.deepEqual([result.width, result.height], [60, 60]);
    assert.equal(shown[0].event, 'image');
    assert.equal(shown[0].payload.data, saved[0].image.imageBase64);
    assert.deepEqual(saved[0].owner, { userId: 'owner', orgId: null, conversationId: 'chat', incognito: false, privateOnly: true });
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
