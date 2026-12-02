/**
 * core/cowork/aiUnavailable.mts: a failure that waiting will not fix (no provider serves the model, no model for the
 * tier, the provider refuses the key) is told apart from a passing one, so Cowork can say plainly that the AI is not
 * available and whom to ask, and offers no fallback that would fail the same way.
 *
 * Run: cd server && node --test core/cowork/aiUnavailable.test.js
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { isAiUnavailable, AI_UNAVAILABLE_TEXT } = require('./aiUnavailable.mts');
const { HttpError } = require('../http/errors');
const { causeOf } = require('./taskSetup.mts');
const { sendConversation } = require('../../routes/coworkConversationStream');

test('no provider, no model for the tier, or a refused key: the AI is not available', () => {
    assert.strictEqual(isAiUnavailable(new Error('Model "x" not found in any configured provider. Check your model tier configuration.')), true);
    assert.strictEqual(isAiUnavailable(new Error('no model for tier fast')), true);
    // What a run and an automation's AI step throw (core/aiTaskRunner.js, core/automationRunner/execAi.js).
    assert.strictEqual(isAiUnavailable(new Error('Could not resolve model for tier: thinking')), true);
    assert.strictEqual(isAiUnavailable(new Error('Could not resolve model for tier fast')), true);
    assert.strictEqual(isAiUnavailable(Object.assign(new Error('Unauthorized'), { status: 401 })), true);
    assert.strictEqual(isAiUnavailable(Object.assign(new Error('Overloaded'), { status: 529 })), false);
    assert.strictEqual(isAiUnavailable(new Error('socket hang up')), false);
    assert.strictEqual(isAiUnavailable(new HttpError(403, 'cowork_plan_refused', 'Not yours')), false, 'our own refusal is not the provider');
});

test('a set-up the AI could not do is the "no model" class, which asks the administrator', () => {
    assert.strictEqual(causeOf(new Error('Model "x" not found in any configured provider.')), 'no_model');
});

test('the conversation says the AI is not available, instead of "please try again"', async () => {
    const sent = [];
    const res = { setHeader() {}, writeHead() {}, flushHeaders() {}, write(chunk) { sent.push(String(chunk)); return true; }, end() {}, on() {}, once() {}, headersSent: false, writableEnded: false };
    await sendConversation(/** @type {any} */ (res), async () => { throw new Error('Model "x" not found in any configured provider.'); });
    const text = sent.join('');
    assert.ok(text.includes('event: error'), text);
    assert.ok(text.includes(AI_UNAVAILABLE_TEXT.slice(0, 30)), text);
    assert.ok(!text.includes('not found in any configured provider'), 'the reason stays in the log');
});
