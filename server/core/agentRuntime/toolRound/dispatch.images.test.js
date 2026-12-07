// @typecheck
/**
 * The images side of the context ./dispatch.js runs a tool call with in an agent chat: a generated or cropped image is
 * kept for the stored answer with its name, as direct chat keeps it, so a reload still shows and downloads it under
 * that name and the next turn's history line carries it.
 *
 * Run: cd server && node --test core/agentRuntime/toolRound/dispatch.images.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { dispatchToolCall } = require('./dispatch');

/** Dispatch one call; answers the turn's context and the context the tool ran with. */
async function contextOfCall() {
    /** @type {any} */
    let seen = null;
    const rc = /** @type {any} */ ({
        onEvent: () => {}, userAuth: {}, userId: 'u1', agent: { id: 'a1', config: {} }, agentId: 'a1', conversation: { id: 'c1', messages: [] },
        messageMetadata: {}, _lentByToolCall: new Map(), _images: [], messages: [], durableMessages: [],
    });
    const deps = /** @type {any} */ ({
        toolDispatcher: () => ({ executeTool: async (/** @type {string} */ _name, /** @type {unknown} */ _args, /** @type {any} */ context) => { seen = context; return 'ok'; } }),
        mayLendOwnerConnection: () => false, connectionResolution: () => ({ isLendingEnabled: () => false }), integrationLogging: () => ({ logToolEgress: () => {} }),
    });
    await dispatchToolCall(rc, deps, /** @type {any} */ ({ toolCall: { id: 't1' }, toolName: 'generate_image', toolArgs: {}, fixedParams: null, policy: { _toolClass: 'local', _blockCats: new Set() } }));
    return { rc, context: seen };
}

test('a generated image is kept for the answer with its filename', async () => {
    const { rc, context } = await contextOfCall();
    context.onImageGenerated({ data: 'AAAA', mimeType: 'image/png', url: '/api/storage/file/users/u1/images/x.png', ref: 'asset:img_0123456789abcdef', filename: 'sunset-logo.png' });
    assert.deepStrictEqual(rc._images, [{ url: '/api/storage/file/users/u1/images/x.png', mimeType: 'image/png', ref: 'asset:img_0123456789abcdef', filename: 'sunset-logo.png' }]);
});

test('an image without a name or a stored address keeps what it has', async () => {
    const { rc, context } = await contextOfCall();
    context.onImageGenerated({ data: 'AAAA', mimeType: null, url: '/uploads/generated/y.png' });
    context.onImageGenerated({ data: 'AAAA', mimeType: 'image/png' });
    assert.deepStrictEqual(rc._images, [{ url: '/uploads/generated/y.png', mimeType: null }]);
});

test('list_images reads the conversation as the turn holds it: the stored rows and this message', async () => {
    const { rc, context } = await contextOfCall();
    rc.durableMessages.push({ role: 'user', content: 'my logo', attachments: [{ name: 'logo.png', type: 'image/png', storageKey: 'users/u1/uploads/upload_1.png' }] });
    assert.strictEqual(context.conversationRows(), rc.durableMessages);
});
