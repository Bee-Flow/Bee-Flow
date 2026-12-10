/**
 * A session that holds its slot for a whole run (`longRun`: a derive backfill or a file import,
 * minutes to hours) takes it from a pool of its own, so it never takes the slots that single code
 * steps of automations and actions share.
 *
 * Run: cd server && node --test automation/codeSandboxSession.longRun.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { openSession, longRunSlotStats } = require('./codeSandboxSession.mts');
const { isAvailable } = require('./codeSandbox');
const { stats, acquireSlot, MAX_PER_KEY } = require('./codeSandboxSlots');

const skip = !isAvailable() && 'isolated-vm is not installed';
const CODE = 'function main(inputs) { return inputs.rows.length; }';

test('a long-run session leaves every shared slot of its org to the code steps', { skip }, async () => {
    const before = stats().running;
    const session = await openSession({ code: CODE, concurrencyKey: 'org-long', longRun: true });
    const held = [];
    try {
        assert.equal(await session.run({ rows: [1, 2] }), 2);
        assert.equal(stats().running, before, 'the shared pool is untouched');
        assert.equal(longRunSlotStats().running, 1, 'the session holds a slot of its own pool');
        // Every slot the org has in the shared pool is still free at once.
        for (let i = 0; i < MAX_PER_KEY; i += 1) {
            held.push(await Promise.race([acquireSlot({ key: 'org-long' }), new Promise((_, reject) => setTimeout(() => reject(new Error('a shared slot was taken')), 1000))]));
        }
    } finally {
        for (const release of held) release();
        session.close();
    }
    assert.equal(longRunSlotStats().running, 0);
});

test('a session without longRun still takes a shared slot', { skip }, async () => {
    const before = stats().running;
    const session = await openSession({ code: CODE, concurrencyKey: 'org-short' });
    try { assert.equal(stats().running, before + 1); } finally { session.close(); }
});
