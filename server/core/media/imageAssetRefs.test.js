'use strict';

/**
 * Image references in documents and template values: `asset:<id>` and the
 * caller's own storage URL become an embedded (downscaled) picture; anybody
 * else's image, or an unknown reference, never does.
 *
 * Run: cd server && node --test core/media/imageAssetRefs.test.js
 */

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { embedImageRefsInHtml, resolveImageRef, resolveImageValues, seams } = require('./imageAssetRefs.mts');

const realSeams = { ...seams };
test.afterEach(() => { Object.assign(seams, realSeams); });

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

function stub({ assets = {} } = {}) {
    const read = [];
    seams.assets = () => ({ get: async (id, userId) => (assets[id] && assets[id].userId === userId ? assets[id] : null) });
    seams.readAsDataUrl = async (key) => { read.push(key); return PNG; };
    seams.shrink = async (dataUrl) => dataUrl;
    return read;
}

test('an asset reference of the caller becomes an embedded picture', async () => {
    const read = stub({ assets: { img_0123456789abcdef01234567: { userId: 'u1', storageKey: 'users/u1/images/a.png' } } });
    const out = await resolveImageRef('asset:img_0123456789abcdef01234567', 'u1');
    assert.deepEqual(out, { dataUrl: PNG });
    assert.deepEqual(read, ['users/u1/images/a.png']);
});

test("another member's asset is refused without saying whether it exists", async () => {
    stub({ assets: { img_0123456789abcdef01234567: { userId: 'u2', storageKey: 'users/u2/images/a.png' } } });
    const out = await resolveImageRef('asset:img_0123456789abcdef01234567', 'u1');
    assert.ok('error' in out);
});

test('the caller\'s own storage URL is embedded; a URL into another user\'s folder is not', async () => {
    const read = stub();
    assert.deepEqual(await resolveImageRef('/api/storage/file/users/u1/images/img_1.png', 'u1'), { dataUrl: PNG });
    assert.ok('error' in await resolveImageRef('/api/storage/file/users/u2/images/img_1.png', 'u1'));
    assert.ok('error' in await resolveImageRef('/api/storage/file/users/u1/../u2/x.png', 'u1'));
    assert.deepEqual(read, ['users/u1/images/img_1.png']);
});

test('in a document body, an own storage URL becomes the picture; a reference (kept by the document store) and everything else stay as written', async () => {
    stub({ assets: { img_0123456789abcdef01234567: { userId: 'u1', storageKey: 'users/u1/images/a.png' } } });
    const html = '<p>Hi</p><img alt="bee" src="asset:img_0123456789abcdef01234567"><img src=\'/api/storage/file/users/u1/uploads/b.jpg\'><img src="https://example.com/x.png">';
    const out = await embedImageRefsInHtml(html, 'u1');
    assert.equal(out.html, `<p>Hi</p><img alt="bee" src="asset:img_0123456789abcdef01234567"><img src='${PNG}'><img src="https://example.com/x.png">`);
    assert.deepEqual(out.problems, []);
});

test('a storage URL that is not the caller\'s is reported and left out of the body', async () => {
    stub();
    const out = await embedImageRefsInHtml('<img src="/api/storage/file/users/u2/images/a.png">', 'u1');
    assert.equal(out.html, '<img src="">');
    assert.equal(out.problems.length, 1);
});

test('template values: a reference becomes the embedded picture, other values are untouched', async () => {
    stub({ assets: { img_0123456789abcdef01234567: { userId: 'u1', storageKey: 'users/u1/images/a.png' } } });
    const out = await resolveImageValues({ photo: 'asset:img_0123456789abcdef01234567', name: 'asset: not a ref', n: 3 }, 'u1');
    assert.deepEqual(out.values, { photo: PNG, name: 'asset: not a ref', n: 3 });
});

test('a large picture is made smaller until it fits the limit', async () => {
    const sharp = require('sharp');
    const { shrinkDataUrl, EMBED_LIMITS } = require('./imageAssetRefs.mts');
    const noise = Buffer.alloc(2400 * 1600 * 3);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) % 251;
    const png = await sharp(noise, { raw: { width: 2400, height: 1600, channels: 3 } }).png().toBuffer();
    const out = await shrinkDataUrl(`data:image/png;base64,${png.toString('base64')}`, EMBED_LIMITS.value);
    assert.ok(out && out.startsWith('data:image/jpeg;base64,'));
    assert.ok(Buffer.from(out.slice(out.indexOf(',') + 1), 'base64').length <= EMBED_LIMITS.value.maxBytes);
});
