'use strict';
/**
 * core/media/chatImageSource.mts: an image named by attachment, by asset ref or by being the
 * only one, read only under the asker's own prefix; another person's key or asset is refused.
 *
 * Run: cd server && node --test core/media/chatImageSource.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { resolveChatImage, sniffImageType } = require('./chatImageSource.mts');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

function sources(assets = {}, shelf = []) {
    const read = [];
    return {
        read,
        assets: () => ({ get: async (id, userId) => (assets[id]?.owner === userId ? assets[id] : null), listForConversation: async () => shelf }),
        storage: () => ({ streamFile: async (key) => { read.push(key); return { stream: Readable.from([PNG]) }; } }),
    };
}

test('an attached image by name, an own asset ref, and the one image on the shelf', async () => {
    const src = sources({ img_abcdef12: { owner: 'u1', storageKey: 'users/u1/images/a.png', mimeType: 'image/png' } });
    const attachments = [{ name: 'Photo.PNG', type: 'image/png', storageKey: 'users/u1/uploads/photo.png' }];
    const byName = await resolveChatImage('photo.png', { userId: 'u1', attachments }, src);
    assert.deepEqual({ name: byName.filename, type: byName.mimeType, size: byName.bytes.length }, { name: 'Photo.PNG', type: 'image/png', size: PNG.length });
    const byRef = await resolveChatImage('asset:img_abcdef12', { userId: 'u1' }, src);
    assert.equal(byRef.mimeType, 'image/png');
    const shelf = sources({}, [{ storageKey: 'users/u1/images/only.png', mimeType: 'image/png' }]);
    assert.equal((await resolveChatImage(undefined, { userId: 'u1', conversationId: 'c1' }, shelf)).bytes.length, PNG.length);
    assert.deepEqual(shelf.read, ['users/u1/images/only.png']);
});

test('someone else\'s asset or key is not read; incognito does not reach assets; nothing to pick is a plain refusal', async () => {
    const src = sources({ img_abcdef12: { owner: 'u2', storageKey: 'users/u2/images/a.png', mimeType: 'image/png' } });
    await assert.rejects(resolveChatImage('asset:img_abcdef12', { userId: 'u1' }, src), /This image is unavailable/);
    const foreign = [{ name: 'x.png', type: 'image/png', storageKey: 'users/u2/uploads/x.png' }];
    await assert.rejects(resolveChatImage('x.png', { userId: 'u1', attachments: foreign }, src), /unavailable/);
    const own = sources({ img_abcdef12: { owner: 'u1', storageKey: 'users/u1/images/a.png', mimeType: 'image/png' } });
    await assert.rejects(resolveChatImage('asset:img_abcdef12', { userId: 'u1', incognito: true }, own), /unavailable/);
    await assert.rejects(resolveChatImage(undefined, { userId: 'u1' }, src, { missing: 'Name the picture.' }), /^Error: Name the picture\.$|Name the picture\./);
    assert.deepEqual(src.read, []);
});

test('image types are told by their bytes', () => {
    assert.equal(sniffImageType(PNG), 'image/png');
    assert.equal(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
    assert.equal(sniffImageType(Buffer.from('RIFF0000WEBP', 'latin1')), 'image/webp');
    assert.equal(sniffImageType(Buffer.from('hello')), '');
});
