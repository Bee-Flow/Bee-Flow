// @typecheck
/**
 * The direct-chat tool context hands list_images the conversation as the turn holds it (core/tools/imageGenTool.js):
 * the history it read and this message's own uploads, which reach the stored row only when the turn ends.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/directChat/toolContext.images.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { createToolContextFactory } = require('./toolContext');
const { buildDispatchOptions } = require('../../../usecases/ai/directChat/toolExecPayloads');

const earlier = { role: 'user', content: 'old', attachments: [{ name: 'a.png', type: 'image/png', storageKey: 'users/ann/uploads/a.png' }] };
const now = { name: 'logo.png', type: 'image/png', storageKey: 'users/ann/uploads/logo.png', url: '/api/storage/file/users/ann/uploads/logo.png' };

function optionsOf(/** @type {Record<string, unknown>} */ turn) {
    const ctx = createToolContextFactory(/** @type {any} */ ({ userId: 'ann', a2uiUi: false, req: { session: {} }, directChatTools: [], ...turn }))({ userAuth: /** @type {any} */ (null), streamed: true });
    return buildDispatchOptions(ctx, null);
}

test('the rows are the history the turn read plus this message with its uploads', () => {
    const options = optionsOf({ resolvedHistory: [earlier], persistedAttachments: [now] });
    assert.deepStrictEqual(options.conversationRows(), [earlier, { role: 'user', attachments: [now] }]);
});

test('a first message, or one before its uploads were read, still answers rows', () => {
    assert.deepStrictEqual(optionsOf({ resolvedHistory: null, persistedAttachments: [now] }).conversationRows(), [{ role: 'user', attachments: [now] }]);
    assert.deepStrictEqual(optionsOf({ resolvedHistory: [earlier], persistedAttachments: Symbol('unset') }).conversationRows(), [earlier, { role: 'user', attachments: [] }]);
});
