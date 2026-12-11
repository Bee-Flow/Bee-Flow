'use strict';

/**
 * The builder chat's save after a call: a save that rebased tells the model on the tool result;
 * one that stopped shows the editor the newer version the draft now holds and ends the turn.
 *
 * Run: cd server && node --test usecases/ai/appStudioBuilder/saveAfterCall.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { saveAfterCall } = require('./saveAfterCall.mts');

function world(persisted) {
    const events = [];
    const errors = [];
    const ctx = {
        send: (event, data) => events.push([event, data]),
        sendError: (code, message) => errors.push([code, message]),
        draftWrap: { appId: 'app-1', version: 5, def: { screens: [] } },
    };
    return { events, errors, ctx, turn: { persistBroken: false }, persist: async () => persisted };
}

test('a save that landed sends the draft; one that rebased adds its hint to the tool result', async () => {
    const plain = world({ ok: true, version: 5 });
    const result = { ok: true, _hints: ['earlier'] };
    assert.deepEqual(await saveAfterCall(plain.turn, result, plain.ctx, plain.persist), { saved: true });
    assert.deepEqual(result._hints, ['earlier']);
    assert.deepEqual(plain.events, [['draft', { appId: 'app-1', definition: { screens: [] }, version: 5 }]]);

    const rebased = world({ ok: true, version: 6, rebased: true });
    const after = { ok: true };
    assert.deepEqual(await saveAfterCall(rebased.turn, after, rebased.ctx, rebased.persist), { saved: true });
    assert.match(after._hints[0], /applied again on that newer version, so both are kept/);
    assert.equal(rebased.turn.persistBroken, false);
});

test('a save that stopped ends the turn with the reason and shows the newer version', async () => {
    const stopped = world({ error: 'This app was saved somewhere else …', stopped: true });
    assert.deepEqual(await saveAfterCall(stopped.turn, { ok: true }, stopped.ctx, stopped.persist), { saved: false, error: 'This app was saved somewhere else …' });
    assert.equal(stopped.turn.persistBroken, true);
    assert.deepEqual(stopped.errors, [['save_conflict', 'This app was saved somewhere else …']]);
    assert.deepEqual(stopped.events.map(([e]) => e), ['draft']);

    const failed = world({ error: 'Could not save the draft: disk full' });
    assert.deepEqual(await saveAfterCall(failed.turn, { ok: true }, failed.ctx, failed.persist), { saved: false, error: 'Could not save the draft: disk full' });
    assert.deepEqual(failed.events, [], 'a save that failed has no newer version to show');
});
