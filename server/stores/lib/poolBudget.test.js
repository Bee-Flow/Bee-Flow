// @typecheck strict
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { poolBudget } = require('./poolBudget.mts');

const original = process.env;
const app = 'postgresql://studio@db/records';
beforeEach(() => {
    process.env = { ...original, CORE_DATABASE_URL: 'postgresql://bee@db/core', CONFIG_INVALIDATION_LISTENER: '1' };
    for (const key of ['DB_POOL_MAX', 'DB_MAX_CONNECTIONS', 'DB_POOL_PROCESSES', 'STUDIO_APP_DATABASE_URL', 'STUDIO_APP_DB_POOL_MAX']) {
        delete process.env[key];
    }
});
after(() => { process.env = original; });

test('one process keeps the existing caps, another login to core shares the pool', () => {
    assert.deepEqual(poolBudget(), { core: 40, app: 0 });
    process.env.STUDIO_APP_DATABASE_URL = 'postgresql://other@db:5432/core';
    assert.deepEqual(poolBudget(), { core: 40, app: 0 });
    process.env.STUDIO_APP_DATABASE_URL = app;
    assert.deepEqual(poolBudget(), { core: 40, app: 20 });
});

test('round the reserve up, divide by the peak process count, then honour smaller caps', () => {
    process.env.DB_MAX_CONNECTIONS = '101';
    process.env.DB_POOL_PROCESSES = '3';
    assert.deepEqual(poolBudget(), { core: 26, app: 0 });
    process.env.STUDIO_APP_DATABASE_URL = app;
    assert.deepEqual(poolBudget(), { core: 17, app: 9 });
    process.env.DB_POOL_MAX = '8';
    process.env.STUDIO_APP_DB_POOL_MAX = '2';
    assert.deepEqual(poolBudget(), { core: 8, app: 2 });
});

test('every configured pool has a slot and all processes together stay within the budget', () => {
    process.env.STUDIO_APP_DATABASE_URL = app;
    for (const [core, studio] of [[40, 20], [1, 200], [200, 1], [1, 1]]) {
        process.env.DB_POOL_MAX = String(core);
        process.env.STUDIO_APP_DB_POOL_MAX = String(studio);
        for (let processes = 1; processes <= 33; processes++) {
            process.env.DB_POOL_PROCESSES = String(processes);
            const budget = poolBudget();
            assert.ok(budget.core >= 1 && budget.core <= core);
            assert.ok(budget.app >= 1 && budget.app <= studio);
            assert.ok(processes * (budget.app + budget.core) <= 80);
            assert.ok(processes * (budget.app + budget.core + 1) < 100);
        }
    }
});

test('a dedicated LISTEN connection per process cannot use the last admin slot', () => {
    process.env.DB_POOL_PROCESSES = '40';
    assert.deepEqual(poolBudget(), { core: 1, app: 0 });
    process.env.CONFIG_INVALIDATION_LISTENER = '0';
    assert.deepEqual(poolBudget(), { core: 2, app: 0 });
});

test('invalid deployment settings and impossible budgets fail before pg can default a zero cap', () => {
    for (const raw of ['0', 'NaN', '1.5', '-2', 'Infinity']) {
        process.env.DB_POOL_PROCESSES = raw;
        assert.throws(poolBudget, /DB_POOL_PROCESSES/);
    }
    process.env.DB_POOL_PROCESSES = '4';
    process.env.DB_MAX_CONNECTIONS = '4';
    assert.throws(poolBudget, /too few/);
    process.env.DB_MAX_CONNECTIONS = '8';
    process.env.STUDIO_APP_DATABASE_URL = app;
    assert.throws(poolBudget, /too few/);
});

test('the real core and optional Studio pools both apply the same limits', async () => {
    process.env.DB_POOL_PROCESSES = '4';
    process.env.STUDIO_APP_DATABASE_URL = app;
    const { pool } = require('../../db');
    const studio = /** @type {import('pg').Pool} */ (require('../appDataDb.mts').appDataPool());
    try {
        assert.equal(pool.options.max, 13);
        assert.equal(studio.options.max, 7);
    } finally {
        await Promise.all([pool.end(), studio.end()]);
    }
});
