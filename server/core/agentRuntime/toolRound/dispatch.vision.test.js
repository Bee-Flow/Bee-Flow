// @typecheck
/**
 * The picture a tool shows to the model (a web screenshot, browse_web's kept shots, view_image) in an agent chat:
 * it goes onto the prompt only for a model that takes images. A text-only model gets no `onViewImage`, so the
 * tool answers that the model cannot see the picture instead of sending image parts the provider refuses.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/agentRuntime/toolRound/dispatch.vision.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { dispatchToolCall } = require('./dispatch');

/** The context the tool is called with, for an agent turn on this model. */
async function contextFor(/** @type {string} */ modelToUse) {
    /** @type {any} */
    let seen = null;
    const rc = /** @type {any} */ ({
        onEvent: () => {}, userAuth: {}, userId: 'u1', agent: { id: 'a1', config: {} }, agentId: 'a1', conversation: { id: 'c1', messages: [] },
        messageMetadata: {}, _lentByToolCall: new Map(), _images: [], messages: [{ role: 'user', content: 'hi' }], modelToUse,
    });
    const deps = /** @type {any} */ ({
        toolDispatcher: () => ({ executeTool: async (/** @type {string} */ _name, /** @type {unknown} */ _args, /** @type {any} */ ctx) => { seen = ctx; return 'ok'; } }),
        mayLendOwnerConnection: () => false, connectionResolution: () => ({ isLendingEnabled: () => false }), integrationLogging: () => ({ logToolEgress: () => {} }),
    });
    await dispatchToolCall(rc, deps, /** @type {any} */ ({ toolCall: { id: 't1' }, toolName: 'web_screenshot', toolArgs: {}, fixedParams: null, policy: { _toolClass: 'external', _blockCats: new Set() } }));
    return { ctx: seen, rc };
}

test('a text-only model gets no way to be shown a picture', async () => {
    const { ctx } = await contextFor('llama3.1:8b');
    assert.strictEqual(ctx.onViewImage, null);
});

test('a model that sees gets the picture on the latest user message', async () => {
    const { ctx, rc } = await contextFor('claude-sonnet-4-5');
    assert.strictEqual(typeof ctx.onViewImage, 'function');
    ctx.onViewImage({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }, 'shot.png');
    assert.ok(Array.isArray(rc.messages[0].content), 'the prompt copy of the user message now carries the image part');
});
