/**
 * The go-live pass: the watch, then the purge of restore points; a failing purge leaves the watch's
 * counts standing.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/goLivePass.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { goLivePass } = require('./goLivePass.mts');

test('the pass counts what the watch ended and the points it purged', async () => {
    assert.deepEqual(await goLivePass({ watch: async () => ({ green: 1 }), purge: async () => 3 }), { green: 1, restore_points_purged: 3 });
    assert.deepEqual(await goLivePass({ watch: async () => ({ watching: 2 }), purge: async () => 0 }), { watching: 2 });
});

test('a failing purge does not fail the watch', async () => {
    assert.deepEqual(await goLivePass({ watch: async () => ({ alerted: 1 }), purge: async () => { throw new Error('down'); } }), { alerted: 1 });
});
