'use strict';

/**
 * list_images gives every picture of the conversation a ref, from the rows the chat turn holds: an agent chat's own
 * conversation (not a direct chat's table), a conversation whose stored rows only open with the session key, and the
 * picture attached in this very message, which is stored only when the turn ends. Only the member's own keys, and
 * nothing in an incognito chat.
 *
 * Run: cd server && node --test core/tools/imageGenTool.listImages.test.js
 */

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const agentStore = require('../../stores/agentStore');
const { executeListImages, toolSeams } = require('./imageGenTool');

/** An asset store in memory; `registered` holds what list_images registered. */
function useAssets(t) {
    /** @type {Array<Record<string, unknown>>} */
    const registered = [];
    t.mock.method(toolSeams, 'assets', () => ({
        register: async (/** @type {Record<string, unknown>} */ a) => { registered.push(a); return { ref: `asset:img_${registered.length}` }; },
        listForConversation: async (/** @type {string} */ userId, /** @type {string} */ conversationId) => registered
            .filter((a) => a.userId === userId && a.conversationId === conversationId)
            .map((a, i) => ({ ref: `asset:img_${i + 1}`, origin: a.origin, storageKey: a.storageKey, mimeType: a.mimeType, conversationId, createdAt: '2026-12-07T10:00:00Z' })),
        listRecent: async () => [],
    }));
    const reads = t.mock.method(agentStore, 'getDirectConversation', async () => { throw new Error('the stored conversation must not be read again'); });
    return { registered, reads };
}

const upload = (/** @type {string} */ key, type = 'image/png') => ({ role: 'user', content: 'here', attachments: [{ name: 'logo.png', type, storageKey: key, url: `/api/storage/file/${key}` }] });

test('an agent chat: the picture the person attached gets a ref, from the turn\'s own rows', async (t) => {
    const { registered, reads } = useAssets(t);
    const rows = [upload('users/u1/uploads/upload_1.png'), { role: 'assistant', content: 'Nice logo.' }];
    const out = await executeListImages({}, { userId: 'u1', orgId: 'o1', conversationId: 'agent-conv-1', conversationRows: () => rows });
    assert.deepStrictEqual(registered, [{ userId: 'u1', organizationId: 'o1', conversationId: 'agent-conv-1', origin: 'uploaded', storageKey: 'users/u1/uploads/upload_1.png', mimeType: 'image/png' }]);
    assert.strictEqual(reads.mock.callCount(), 0);
    assert.deepStrictEqual(out.images.map((i) => i.ref), ['asset:img_1']);
    assert.doesNotMatch(out.message, /upload/);
});

test('the picture of this message counts, and a generated one keeps its origin', async (t) => {
    const { registered } = useAssets(t);
    const rows = [
        { role: 'assistant', content: '', images: [{ url: '/api/storage/file/users/u1/images/abc--sunset.png', ref: 'asset:img_0' }] },
        upload('users/u1/uploads/upload_2.jpg', 'image/jpeg'),
    ];
    await executeListImages({ scope: 'conversation' }, { userId: 'u1', orgId: null, conversationId: 'c1', conversationRows: () => rows });
    assert.deepStrictEqual(registered.map((a) => [a.origin, a.storageKey]), [
        ['generated', 'users/u1/images/abc--sunset.png'],
        ['uploaded', 'users/u1/uploads/upload_2.jpg'],
    ]);
});

test('another person\'s key is never registered, and an incognito chat registers nothing', async (t) => {
    const { registered } = useAssets(t);
    await executeListImages({}, { userId: 'u1', conversationId: 'c1', conversationRows: () => [upload('users/u2/uploads/theirs.png')] });
    assert.deepStrictEqual(registered, []);
    await executeListImages({}, { userId: 'u1', conversationId: 'c1', incognito: true, conversationRows: () => [upload('users/u1/uploads/mine.png')] });
    assert.deepStrictEqual(registered, []);
});
