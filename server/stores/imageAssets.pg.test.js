// @typecheck
/**
 * Image assets on a real Postgres (PGlite): a stable reference per stored
 * image, only its owner can read it, only keys in the owner's own folder are
 * registered, and the listings are the owner's own.
 *
 * Run: cd server && node --test stores/imageAssets.pg.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { pgliteDb } = require('../testUtils/pgliteDb');
const { makeImageAssetStore, IMAGE_ASSETS_DDL, assetIdOf } = require('./imageAssets.mts');

const { pg, db } = pgliteDb();
const store = makeImageAssetStore(db);

before(async () => { for (const sql of IMAGE_ASSETS_DDL) await pg.exec(sql); });
after(async () => { await pg.close(); });

test('a stored image gets one stable reference, and only its owner can read it', async () => {
    const a = await store.register({ userId: 'u1', organizationId: 'o1', conversationId: 'c1', origin: 'generated', storageKey: 'users/u1/images/a.png', mimeType: 'image/png' });
    assert.ok(a);
    assert.match(a.ref, /^asset:img_[0-9a-f]{24}$/);
    assert.equal(assetIdOf(a.ref), a.id);
    const again = await store.register({ userId: 'u1', conversationId: 'c2', origin: 'generated', storageKey: 'users/u1/images/a.png' });
    assert.equal(again?.id, a.id, 'the same key keeps its reference');
    assert.equal(again?.conversationId, 'c1', 'and the conversation it came from');
    assert.equal((await store.get(a.id, 'u1'))?.storageKey, 'users/u1/images/a.png');
    assert.equal(await store.get(a.id, 'u2'), null);
});

test("a key outside the owner's own folder is never registered", async () => {
    assert.equal(await store.register({ userId: 'u1', origin: 'uploaded', storageKey: 'users/u2/uploads/x.png' }), null);
    assert.equal(await store.register({ userId: 'u1', origin: 'uploaded', storageKey: 'users/u1/../u2/x.png' }), null);
    assert.equal(await store.register({ userId: 'u2', origin: 'uploaded', storageKey: 'users/u1/images/a.png' }), null, 'nor taken over by another user');
});

test('the listings are the owner\'s own: one conversation, and the most recent', async () => {
    await store.register({ userId: 'u3', conversationId: 'c9', origin: 'uploaded', storageKey: 'users/u3/uploads/one.jpg' });
    await store.register({ userId: 'u3', conversationId: 'c8', origin: 'generated', storageKey: 'users/u3/images/two.png' });
    await store.register({ userId: 'u4', conversationId: 'c9', origin: 'generated', storageKey: 'users/u4/images/other.png' });
    assert.deepStrictEqual((await store.listForConversation('u3', 'c9', 10)).map((x) => x.storageKey), ['users/u3/uploads/one.jpg']);
    assert.deepStrictEqual((await store.listRecent('u3', 10)).map((x) => x.origin).sort(), ['generated', 'uploaded']);
});

test('only a well-formed reference names an asset', () => {
    for (const v of ['asset:img_zz', 'img_abc', 'asset:other_1234567890', null, 5, 'asset:img_12345678;drop']) assert.equal(assetIdOf(v), null);
});
