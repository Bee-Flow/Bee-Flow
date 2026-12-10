/**
 * The conversion as a step before a plan (./storedComputedConvert.mts
 * convertUnlessMarked) can never be why the plan's transaction fails: it reads
 * the schema's mark first, runs under a savepoint with its own lock time-out,
 * and hands the transaction back as it found it. Real Postgres through PGlite.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/storedComputedConvert.beforePlan.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { newPglite } = require('../../testUtils/pgliteTemplate');
const { pgliteQuery } = require('../../testUtils/pglitePool');
const { convertUnlessMarked, convertBeforePlan, computedModeOf, LOCK_TIMEOUT_ENV } = require('./storedComputedConvert.mts');

let pg = null;
let schemaSeq = 0;
const query = (sql, params) => pgliteQuery(pg)(sql, params);
const lockTimeout = async () => (await query('SHOW lock_timeout')).rows[0].lock_timeout;

/**
 * Run `fn` in a transaction on a fresh schema, as a plan's caller does. The client it gets
 * counts what it is sent and notes the lock time-out in force each time the conversion looks
 * for generated columns.
 */
async function inSchema(fn) {
    const client = { sent: 0, during: [] };
    client.query = async (sql, params) => {
        client.sent += 1;
        if (String(sql).includes('attgenerated')) client.during.push(await lockTimeout());
        return query(sql, params);
    };
    await pg.exec(`CREATE SCHEMA before_${++schemaSeq}`);
    await query('BEGIN');
    try {
        await query(`SET LOCAL search_path = before_${schemaSeq}, pg_temp`);
        return await fn(client);
    } finally {
        await query('ROLLBACK');
    }
}

test.before(() => { pg = newPglite(); });
test.after(async () => { if (pg) await pg.close(); });

test('an unmarked schema is converted with the lock time-out of the conversion, and the caller gets its own back', async () => {
    await inSchema(async (client) => {
        await query(`SET LOCAL lock_timeout = '2s'`);
        const outcome = await convertUnlessMarked(client, { tables: [] }, { lockTimeoutMs: 700 });
        assert.deepEqual(outcome, { tables: 0, columns: 0, failed: [] });
        assert.deepEqual(client.during, ['700ms', '700ms']);
        assert.equal(await lockTimeout(), '2s');
        assert.equal(await computedModeOf({ query }), 'trigger');

        // Marked: the next plan reads the mark and nothing else.
        client.sent = 0;
        assert.equal(await convertUnlessMarked(client, { tables: [] }), null);
        assert.equal(client.sent, 2);
    });
});

test('a conversion that fails as a whole is undone, said in one line without the message of the database, and the plan goes on', async () => {
    await inSchema(async (client) => {
        // A mark table the conversion cannot write its mark to: the last thing it does fails.
        await query('CREATE TABLE "_meta" (key TEXT, value TEXT)');
        await query(`SET LOCAL lock_timeout = '3s'`);
        const lines = [];
        const outcome = await convertUnlessMarked(client, { tables: [] }, { log: { warn: (m) => lines.push(m) }, lockTimeoutMs: 5 });
        assert.equal(outcome, null);
        assert.deepEqual(lines, [`[StudioEngine] before_${schemaSeq}: stored computed fields stay generated columns for now (the schema 42P10)`]);
        // The transaction is as it was and still takes statements: the plan runs after this.
        assert.equal(await lockTimeout(), '3s');
        assert.equal(await computedModeOf({ query }), null, 'not marked: the next plan tries again');
        await query('CREATE TABLE after_the_step (id TEXT)');
    });
});

test('the step for an engine is the same conversion, with the lock time-out from the environment', async (t) => {
    process.env[LOCK_TIMEOUT_ENV] = '1234';
    t.after(() => { delete process.env[LOCK_TIMEOUT_ENV]; });
    await inSchema(async (client) => {
        await convertBeforePlan({ tables: [] })(client);
        assert.deepEqual(client.during, ['1234ms', '1234ms']);
        assert.equal(await lockTimeout(), '0');
    });
});
