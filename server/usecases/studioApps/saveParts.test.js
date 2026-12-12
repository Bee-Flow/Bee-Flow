'use strict';
/**
 * A builder's waiting changes that their own later save took back (usecases/studioApps/saveParts.mts
 * withdrawAll): each is withdrawn, and once nothing of the app waits the owner's "a change waits"
 * notices go; while something still waits, they stay.
 * Run: cd server && node --test usecases/studioApps/saveParts.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { withdrawAll } = require('./saveParts.mts');

const APP = { id: 'app_1', userId: 'u-owner', name: 'Tickets' };

function deps(stillWaiting) {
    const decided = [];
    const settled = [];
    return {
        decided, settled,
        pending: () => ({
            decideChange: async (_appId, id, status) => { decided.push([id, status]); return true; },
            listChanges: async () => stillWaiting,
        }),
        settledNotice: async (app) => { settled.push(app.id); },
    };
}

test('a withdrawn change that was the last to wait takes the owner\'s waiting notices away', async () => {
    const d = deps([]);
    await withdrawAll(d, APP, 'u-builder', [{ id: 'apc_1' }]);
    assert.deepEqual(d.decided, [['apc_1', 'withdrawn']]);
    assert.deepEqual(d.settled, ['app_1']);
});

test('while another change waits, or when nothing was withdrawn, the notices stay', async () => {
    const d = deps([{ id: 'apc_2' }]);
    await withdrawAll(d, APP, 'u-builder', [{ id: 'apc_1' }]);
    await withdrawAll(d, APP, 'u-builder', []);
    assert.deepEqual(d.settled, []);
});
