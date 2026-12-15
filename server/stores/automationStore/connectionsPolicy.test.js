'use strict';

/**
 * Whose connections runs use (definition.runPolicy.connections) cannot be moved
 * by a writer that is not the owner: the store keeps the stored value.
 *
 * Run: node --test stores/automationStore/connectionsPolicy.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const { keepConnectionsPolicy, modeOf } = require('./connectionsPolicy');

const rowFor = stored => ({ definition_json: stored });
const def = (connections, extra = {}) => ({ trigger: { id: 't' }, steps: [], ...extra, ...(connections ? { runPolicy: { ...(extra.runPolicy || {}), connections } } : {}) });

test('modeOf: only the literal "caller" counts', () => {
    assert.strictEqual(modeOf(def('caller')), 'caller');
    for (const d of [def(null), def('owner'), def('x'), null, {}]) assert.strictEqual(modeOf(d), 'owner');
});

test('a non-owner writer (stage compensate, upgrade, evolution rollback, install) cannot switch it on or off', () => {
    const on = keepConnectionsPolicy(rowFor(def(null)), { definition: def('caller') }, false);
    assert.strictEqual(modeOf(on.definition), 'owner');
    const off = keepConnectionsPolicy(rowFor(def('caller')), { definition: def(null, { runPolicy: { retry: { max: 2 } } }) }, false);
    assert.strictEqual(off.definition.runPolicy.connections, 'caller');
    assert.deepStrictEqual(off.definition.runPolicy.retry, { max: 2 }, 'the rest of the policy is the writer\'s');
});

test('even a writer acting AS the owner (rollback, upgrade) cannot; only a route that proved the owner role may', () => {
    const asOwner = keepConnectionsPolicy(rowFor(def(null)), { definition: def('caller') }, false);
    assert.strictEqual(modeOf(asOwner.definition), 'owner');
    const byRoute = keepConnectionsPolicy(rowFor(def(null)), { definition: def('caller') }, true);
    assert.strictEqual(modeOf(byRoute.definition), 'caller');
});

test('writes that do not touch the mode, or carry no definition, pass through unchanged', () => {
    const c = rowFor(def('caller'));
    const same = { definition: def('caller') };
    assert.strictEqual(keepConnectionsPolicy(c, same, false), same);
    const noDef = { title: 'x' };
    assert.strictEqual(keepConnectionsPolicy(c, noDef, false), noDef);
});

test('a row that is gone is left to the caller to report', () => {
    const u = { definition: def('caller') };
    assert.strictEqual(keepConnectionsPolicy(undefined, u, false), u);
});
