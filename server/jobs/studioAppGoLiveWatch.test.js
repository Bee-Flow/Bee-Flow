'use strict';

/**
 * The job of the watch after a go-live: it runs the pass it is handed, behind the apps module gate,
 * and starts once. The pass itself is tested in appStudio/goLive/watch.test.js.
 *
 * Run: cd server && node --test jobs/studioAppGoLiveWatch.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const job = require('./studioAppGoLiveWatch.mts');

test('a tick runs the pass and answers its counts', async () => {
    assert.deepEqual(await job.watchTick(async () => ({ green: 1, watching: 2 })), { green: 1, watching: 2 });
});

test('start mounts the tick behind the apps module gate, once', (t) => {
    t.after(() => job.stop());
    const gated = [];
    const gate = (module, tick, name) => { gated.push([module, typeof tick, name]); return async () => {}; };
    job.start({ pass: async () => ({}), gate, pool: {} });
    job.start({ pass: async () => ({}), gate, pool: {} });
    assert.deepEqual(gated, [['apps', 'function', 'studioGoLiveWatch']]);
});
