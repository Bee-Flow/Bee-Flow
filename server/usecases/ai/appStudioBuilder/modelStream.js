// @typecheck strict
/**
 * App Studio Builder — one model round on the wire.
 *
 * The retry/assembly shell is shared with the automation builder
 * (usecases/ai/builderShared.js); this module pins THIS route's thinking
 * emitter and log prefix onto it.
 */

const { streamWithRetry: sharedStreamWithRetry } = require('../builderShared');

// Keep provider reasoning inside the current model exchange, including
// discussion and team sessions. The editor follows actual work events.
/** @type {import('../builderShared').BuilderThinkingEmitter} */
const APP_SSE_THINKING = {
    start: () => {},
    delta: () => {},
    stop: () => {},
};

// Retry/assembly shell shared with the automation builder (builderShared.js);
// this wrapper pins the route's thinking emitter and log prefix.
/**
 * @param {Parameters<typeof sharedStreamWithRetry>[0]} adapter
 * @param {Parameters<typeof sharedStreamWithRetry>[1]} cfg
 * @param {string} modelId
 * @param {Parameters<typeof sharedStreamWithRetry>[3]} messages
 * @param {Parameters<typeof sharedStreamWithRetry>[4]} options
 * @param {import('../builderShared').BuilderStreamOptions} [opts]
 */
function streamWithRetry(adapter, cfg, modelId, messages, options, opts = {}) {
    return sharedStreamWithRetry(adapter, cfg, modelId, messages, options, {
        emitThinking: APP_SSE_THINKING,
        logPrefix: '[AppStudioBuilder]',
        ...opts,
    });
}

module.exports = { streamWithRetry, APP_SSE_THINKING };
