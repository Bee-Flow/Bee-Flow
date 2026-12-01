// @typecheck
/**
 * The dispatch of one tool call (./dispatch.js) in a Cowork run: right before the call it asks whether the run may still
 * reach outside (core/cowork/runLease.mts). One that was stopped, or closed meanwhile, makes no call; a chat turn never asks.
 *
 * Run: cd server && node --test core/agentRuntime/toolRound/dispatch.coworkRun.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { dispatchToolCall } = require('./dispatch');
const { createRunActivity } = require('../../cowork/runActivity.mts');

/** Dispatch one call with this run context; answers the outcome and the calls that were made. */
async function dispatched(/** @type {unknown} */ coworkRun) {
    const made = /** @type {string[]} */ ([]);
    const rc = /** @type {any} */ ({
        onEvent: () => {}, userAuth: {}, userId: 'u1', agent: { id: 'a1', config: {} }, agentId: 'a1', conversation: { id: 'c1', messages: [] },
        messageMetadata: coworkRun ? { coworkRun } : {}, _lentByToolCall: new Map(), _images: [], messages: [],
    });
    const deps = /** @type {any} */ ({
        toolDispatcher: () => ({ executeTool: async (/** @type {string} */ name) => { made.push(name); return 'ok'; } }),
        mayLendOwnerConnection: () => false, connectionResolution: () => ({ isLendingEnabled: () => false }), integrationLogging: () => ({ logToolEgress: () => {} }),
    });
    const outcome = await dispatchToolCall(rc, deps, /** @type {any} */ ({ toolCall: { id: 't1' }, toolName: 'outlook_send', toolArgs: {}, fixedParams: null, policy: { _toolClass: 'local', _blockCats: new Set() } }));
    return { outcome, made };
}

test('a run that may go on makes its call, and so does a chat turn', async () => {
    assert.deepStrictEqual((await dispatched(createRunActivity({ mayGoOn: async () => {} }))).made, ['outlook_send']);
    assert.deepStrictEqual((await dispatched(createRunActivity())).made, ['outlook_send']);
    assert.deepStrictEqual((await dispatched(null)).made, ['outlook_send']);
});

test('a run that ended makes none: nothing leaves, and the model reads why', async () => {
    const { outcome, made } = await dispatched(createRunActivity({ mayGoOn: async () => { throw new Error('You stopped this run.'); } }));
    assert.deepStrictEqual([made, outcome.blocked, outcome.policyReason], [[], true, 'aborted']);
    assert.match(String(outcome.finalToolResult), /You stopped this run/);
});
