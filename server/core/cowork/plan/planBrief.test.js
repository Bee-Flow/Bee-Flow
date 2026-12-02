// @typecheck
/**
 * Which instructions a plan was made from (./planBrief.mts).
 *
 * Run: cd server && node --test core/cowork/plan/planBrief.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { briefHashOf, madeFromOther } = require('./planBrief.mts');

const ITEM = { prompt: 'Tell me.', enabledApps: ['gmail', 'drive'], modelTier: 'thinking' };

test('the sentence, the apps and the AI count; blanks, an order and "automatic" do not', () => {
    const hash = briefHashOf(ITEM);
    assert.strictEqual(briefHashOf({ ...ITEM, prompt: '  Tell me. ', enabledApps: ['drive', 'gmail'] }), hash);
    for (const over of [{ prompt: 'Tell me more.' }, { enabledApps: ['gmail'] }, { enabledApps: null }, { modelTier: 'fast' }]) assert.notStrictEqual(briefHashOf({ ...ITEM, ...over }), hash);
    assert.strictEqual(briefHashOf({ ...ITEM, modelTier: 'auto' }), briefHashOf({ ...ITEM, modelTier: null }));
    assert.notStrictEqual(briefHashOf({ ...ITEM, enabledApps: [] }), briefHashOf({ ...ITEM, enabledApps: null }), 'no apps is not any app');
});

test('a plan that never said what it was made from is not older', () => {
    assert.strictEqual(madeFromOther(ITEM, null), false);
    assert.strictEqual(madeFromOther(ITEM, briefHashOf(ITEM)), false);
    assert.strictEqual(madeFromOther(ITEM, 'other'), true);
});
