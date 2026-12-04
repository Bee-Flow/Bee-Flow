'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { createSlotPool } = require('./slotPool');

test('slotPool: up to max run at once, the rest wait first come first served', async () => {
    const pool = createSlotPool({ max: 2, maxWaitMs: 1000 });
    await pool.acquire();
    await pool.acquire();
    assert.strictEqual(pool.busy(), true);
    const order = [];
    const third = pool.acquire().then(() => order.push('third'));
    const fourth = pool.acquire().then(() => order.push('fourth'));
    assert.strictEqual(pool.waiting(), 2);
    pool.release();
    await third;
    assert.deepStrictEqual(order, ['third']);
    pool.release();
    await fourth;
    assert.deepStrictEqual(order, ['third', 'fourth']);
    assert.strictEqual(pool.waiting(), 0);
    pool.release();
    pool.release();
    assert.strictEqual(pool.busy(), false);
});

test('slotPool: a wait past maxWaitMs gives up with queue_timeout and leaves the line', async () => {
    const pool = createSlotPool({ max: 1, maxWaitMs: 20 });
    await pool.acquire();
    await assert.rejects(pool.acquire(), /queue_timeout/);
    assert.strictEqual(pool.waiting(), 0);
    pool.release();
    await pool.acquire();
    pool.release();
});

test('slotPool: a release too many never drives the count below zero', async () => {
    const pool = createSlotPool({ max: 1, maxWaitMs: 20 });
    pool.release();
    await pool.acquire();
    assert.strictEqual(pool.busy(), true, 'the extra release did not leave a phantom free slot');
    pool.release();
});
