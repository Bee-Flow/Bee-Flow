'use strict';
/**
 * The order the agents of a team run work in (./schedule.mts), and its ceilings (./runBudget.mts).
 * Run: cd server && node --test usecases/ai/appStudioBuilder/team/schedule.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInOrder } = require('./schedule.mts');
const { RunBudget } = require('./runBudget.mts');

/** A run function that records when each item starts and ends, and how many work at once. */
function recorder(fail = []) {
    const log = [];
    const flight = { now: 0, most: 0 };
    const run = async (item) => {
        log.push(`start ${item.id}`);
        flight.now += 1;
        flight.most = Math.max(flight.most, flight.now);
        await new Promise((resolve) => setImmediate(resolve));
        flight.now -= 1;
        log.push(`end ${item.id}`);
        return !fail.includes(item.id);
    };
    return { log, flight, run };
}

test('an agent starts when what it waits for has finished; agents that wait for nothing start together', async () => {
    const r = recorder();
    await runInOrder([{ id: 'data', after: [] }, { id: 'a', after: ['data'] }, { id: 'b', after: ['data'] }, { id: 'c', after: ['a'] }], { parallel: 0, run: r.run, stopped: () => false, skipped: () => assert.fail('nothing is skipped') });
    assert.deepEqual(r.log.slice(0, 2), ['start data', 'end data']);
    assert.ok(r.log.indexOf('start c') > r.log.indexOf('end a'));
    assert.equal(r.flight.most, 2, 'a and b worked at the same moment');
});

test('no more agents work at once than the limit, and every one of them still runs', async () => {
    const r = recorder();
    await runInOrder(['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, after: [] })), { parallel: 2, run: r.run, stopped: () => false, skipped: () => undefined });
    assert.equal(r.flight.most, 2);
    assert.equal(r.log.filter((l) => l.startsWith('end')).length, 5);
});

test('an agent that waits for one that did not finish never starts, and neither do the ones that wait for it', async () => {
    const r = recorder(['data']);
    const skipped = [];
    await runInOrder([{ id: 'data', after: [] }, { id: 'a', after: ['data'] }, { id: 'b', after: ['a'] }, { id: 'free', after: [] }], {
        parallel: 0, run: r.run, stopped: () => false, skipped: (item, because) => skipped.push([item.id, because]),
    });
    assert.deepEqual(skipped, [['a', 'data'], ['b', 'a']]);
    assert.ok(r.log.includes('end free'), 'an agent that waits for nothing is not held up');
    assert.ok(!r.log.includes('start a'));
});

test('once the run is stopped nothing new starts; what was running is awaited and the rest is told it never started', async () => {
    const r = recorder();
    let stopped = false;
    const skipped = [];
    await runInOrder([{ id: 'a', after: [] }, { id: 'b', after: ['a'] }], {
        parallel: 0, stopped: () => stopped, skipped: (item, because) => skipped.push([item.id, because]),
        run: async (item) => { const ok = await r.run(item); stopped = true; return ok; },
    });
    assert.deepEqual(r.log, ['start a', 'end a']);
    assert.deepEqual(skipped, [['b', null]]);
});

test('the run\'s ceilings: tokens of every loop count, 0 means no limit, and the cost comes from the price of the tokens', () => {
    const budget = new RunBudget({ maxTokens: 100, maxCostCents: 0 });
    budget.note('a#1', { inputTokens: 30, outputTokens: 10 });
    budget.note('b#2', { inputTokens: 40, outputTokens: 10 });
    assert.equal(budget.over(), null);
    // The totals of a loop are running totals: the newest replaces the older.
    budget.note('a#1', { inputTokens: 45, outputTokens: 10 });
    assert.equal(budget.used().tokens, 105);
    assert.equal(budget.over(), 'tokens');

    const free = new RunBudget({ maxTokens: 0, maxCostCents: 0 });
    free.note('a#1', { inputTokens: 9e9, outputTokens: 9e9 });
    assert.equal(free.over(), null, '0 is no limit');

    // Each loop is priced on the model it ran on: the agents may work on a cheaper tier than the coordinator.
    const price = { heavy: 1000, light: 4000 };
    const priced = new RunBudget({ maxTokens: 0, maxCostCents: 50 }, (modelId, input, output) => (input + output) / price[modelId]);
    priced.note('coordinator#1', { inputTokens: 300, outputTokens: 100 }, 'heavy');
    assert.equal(priced.used().costCents, 40);
    assert.equal(priced.over(), null);
    priced.note('a#2', { inputTokens: 300, outputTokens: 100 }, 'light');
    assert.equal(priced.used().costCents, 50, 'the same tokens on the lighter model cost a quarter');
    assert.equal(priced.over(), 'cost');
    assert.equal(new RunBudget({ maxTokens: 0, maxCostCents: 1 }, () => { throw new Error('no price'); }).over(), null, 'a model without a price has no cost to stop on');
});
