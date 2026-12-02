// @typecheck
'use strict';

/**
 * What GET /api/automation/:id answers on the steps Cowork made for one of its items (crudContext.coworkOwnedAnswer,
 * which the route sends as its 404): no automation for a builder to open, a code, and the item for its owner only.
 * An ordinary automation gets no such answer and opens as before.
 *
 * Run: node --test routes/automation/crudContext.coworkOwned.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { coworkOwnedAnswer } = require('./crudContext');

const OWNER = { role: 'owner' };

test('an ordinary automation gets no Cowork answer', () => {
    assert.strictEqual(coworkOwnedAnswer({ coworkScheduleId: null }, OWNER), null);
    assert.strictEqual(coworkOwnedAnswer({}, OWNER), null);
});

test('Cowork\'s own steps: a code, no automation, and the item for its owner', () => {
    const answer = /** @type {Record<string, unknown>} */ (coworkOwnedAnswer({ coworkScheduleId: 'item-7' }, OWNER));
    assert.deepStrictEqual([answer.code, answer.details, answer.automation], ['automation_cowork_owned', { coworkItemId: 'item-7' }, undefined]);
});

test('anyone else with access is not told which item holds them', () => {
    for (const role of ['edit', 'view', 'run']) {
        const answer = /** @type {Record<string, unknown>} */ (coworkOwnedAnswer({ coworkScheduleId: 'item-7' }, { role }));
        assert.deepStrictEqual([answer.code, answer.details], ['automation_cowork_owned', undefined], role);
    }
});
