// @typecheck
/**
 * Run now (./coworkRunner.js runNow), on the real Cowork store (PGlite): the run is claimed before the press is answered,
 * so a second press starts nothing beside it and Stop has a run to stop; a start that breaks off gives the claim back.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/cowork/coworkRunner.runNow.pg.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { pg, store } = require('../../stores/coworkStore.testkit').coworkStoreOnPglite();

const { OPEN_POLICY } = require('../entitlements/coworkPolicy.mts');
const runner = require('./coworkRunner');
const { stopWork } = require('../../usecases/coworkStop.mts');

async function item() {
    const s = await store.createSchedule({ userId: 'u-now', title: 'Radar', prompt: 'p', repeatInterval: 'daily', nextRunAt: new Date(Date.now() + 1e7).toISOString() });
    return /** @type {NonNullable<typeof s>} */ (s);
}
const runsOf = async (/** @type {string} */ id) => (await pg.query('SELECT status FROM cowork_runs WHERE schedule_id = $1 ORDER BY started_at', [id])).rows.map((r) => /** @type {any} */ (r).status);
const settled = async (/** @type {() => Promise<boolean>} */ done) => { for (let i = 0; i < 200 && !await done(); i += 1) await new Promise((r) => { setTimeout(r, 10); }); };

test('the run exists when the press is answered; a second press is refused and starts nothing', async () => {
    const s = await item();
    // The owner's policy cannot be read yet: the run waits before its first step.
    let goOn = () => {};
    const waiting = new Promise((resolve) => { goOn = () => resolve(undefined); });
    const deps = { policyOf: async () => { await waiting; return OPEN_POLICY; }, orgRefusal: async () => null, budgetRefusal: async () => null };
    try {
        assert.strictEqual(await runner.runNow(s, deps), true);
        assert.deepStrictEqual([await runsOf(s.id), (await store.getSchedule(s.id))?.lastStatus], [['running'], 'running']);
        assert.strictEqual(await runner.runNow(s), false);
        assert.deepStrictEqual(await runsOf(s.id), ['running']);
        assert.deepStrictEqual(await stopWork(/** @type {any} */ (await store.getSchedule(s.id))), { stopped: true, what: 'run' });
    } finally {
        goOn();
        await settled(async () => !(await runsOf(s.id)).includes('running'));
    }
    assert.deepStrictEqual(await runsOf(s.id), ['stopped'], 'one run, and it ended before its first round');
});

test('a start that breaks off before its run gives the claim back: the item is free', async () => {
    const s = await item();
    assert.strictEqual(await runner.runNow(s, { policyOf: async () => { throw new Error('unreadable'); } }), true);
    await settled(async () => (await runsOf(s.id)).length === 0);
    assert.deepStrictEqual([await runsOf(s.id), (await store.getSchedule(s.id))?.lastStatus], [[], 'pending']);
});
