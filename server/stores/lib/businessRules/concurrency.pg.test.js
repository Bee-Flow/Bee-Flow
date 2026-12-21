'use strict';
/** Real PostgreSQL, separate checked-out connections. Observe the actual lock
 * wait before releasing the first writer. No sleeps to guess which ran first. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { pgRacePool, waitForLock } = require('../../../testUtils/pgRace.mts');
const { migrationPlan } = require('../../../appStudio/dataModel');
const { app, model, total, approval, parent, policy, pgRulesEngine } = require('./rules.testkit');
const { asWriter, reviewOf } = require('./actor.mts');
const { lockModelOwner } = require('../../studioAppData/migrationGuard.mts');

const insert = 'INSERT INTO tasks(id, region, amount) VALUES(?, ?, ?)';
const result = promise => promise.then(answer => ({ answer }), refusal => ({ refusal }));

async function pair(t, pool, initial = []) {
    const id = 'rule_' + randomUUID();
    const calls = [app.userId, id];
    const a = await pool.connect(), b = await pool.connect();
    t.after(async () => {
        await Promise.all([a.query('ROLLBACK'), b.query('ROLLBACK')]);
        a.release();
        b.release();
        // Only a freshly generated schema belongs to this test.
        await pool.query('DROP SCHEMA IF EXISTS "app_' + id + '" CASCADE');
    });
    const replica = client => pgRulesEngine(async () => ({ query: client.query.bind(client), release() {} }));
    const first = replica(a), second = replica(b);
    assert.notEqual(a.processID, b.processID);
    await first.applyMigration(...calls, migrationPlan({ tables: [] }, model, { dialect: 'pg' }), {
        targetVersion: 1, ...(initial.length ? { rulePolicy: policy(initial) } : {}),
    });
    return { id, calls, a, b, first, second, blocked: () => waitForLock(pool, a.processID, b.processID) };
}

test('Studio business rules under concurrent writers and concurrent activation', async t => {
    const pool = await pgRacePool(t, 'Studio rules');
    if (!pool) return;

    await t.test('a SQLite model save excludes publication without blocking its own blob checksum update', async t => {
        const { id, a, b, blocked } = await pair(t, pool);
        const schema = '"app_' + id + '"';
        const table = schema + '.studio_apps';
        await pool.query(`CREATE TABLE ${table}(id text PRIMARY KEY, user_id text, project_id text, db_sha256 text)`);
        await pool.query(`INSERT INTO ${table} (id, user_id) VALUES ($1, $2)`, [id, app.userId]);
        await a.query(`BEGIN; SET LOCAL search_path TO ${schema}`);
        assert.equal((await lockModelOwner(a, id, app.userId, false)).rows.length, 1);
        const publication = result(b.query(`SELECT db_sha256 FROM ${table} WHERE id=$1 FOR UPDATE`, [id]));
        await blocked();
        const flush = await pool.connect();
        try {
            await flush.query("BEGIN; SET LOCAL lock_timeout='2s'");
            const updated = await flush.query(`UPDATE ${table} SET db_sha256='saved' WHERE id=$1`, [id]);
            assert.equal(updated.rowCount, 1);
            await flush.query('COMMIT');
        } finally {
            await flush.query('ROLLBACK');
            flush.release();
        }
        await a.query('COMMIT');
        assert.equal((await publication).answer?.rows[0].db_sha256, 'saved');
    });

    await t.test('two writers, distinct rows in a previously empty group, exactly one commits', async t => {
        const { calls, first, second, blocked } = await pair(t, pool, [total]);
        let waiting;
        await first.transaction(...calls, {}, async run => {
            await run(insert, ['a', 'same', 6]);
            waiting = result(second.exec(...calls, insert, ['b', 'same', 6]));
            await blocked();
        });
        assert.equal((await waiting).refusal?.code, 'business_rule');
        const { rows } = await second.query(...calls, 'SELECT id FROM tasks');
        assert.deepEqual(rows, [{ id: 'a' }]);
    });

    await t.test('a stale tab sees the first activation which was already in flight', async t => {
        const { calls, a, first, second, blocked } = await pair(t, pool);
        await a.query('BEGIN');
        await first.applyMigration(...calls, [], { client: a, rulePolicy: policy([total], 2), targetVersion: 2 });
        const waiting = result(second.exec(...calls, insert, ['b', 'same', 11]));
        await blocked();
        await a.query('COMMIT');
        assert.equal((await waiting).refusal?.code, 'business_rule');
        const { rows } = await first.query(...calls, 'SELECT id FROM tasks');
        assert.deepEqual(rows, []);
    });

    await t.test('two processes claim the same submission only once, also before the first rule', async t => {
        const { calls, id, first, second, blocked } = await pair(t, pool);
        const submit = run => asWriter(id, { role: 'member' }, [], run, { operation: 'one-commit' });
        let waiting;
        await submit(() => first.transaction(...calls, {}, async run => {
            await run(insert, ['a', 'r', 6]);
            waiting = result(submit(() => second.exec(...calls, insert, ['b', 'r', 6])));
            await blocked();
        }));
        assert.equal((await waiting).refusal?.code, 'transaction_duplicate');
        const { rows } = await first.query(...calls, 'SELECT id FROM tasks');
        assert.deepEqual(rows, [{ id: 'a' }]);
    });

    await t.test('activation checks a write that started after preview and refuses incompatible facts', async t => {
        const { calls, first, second, blocked } = await pair(t, pool);
        let waiting;
        await first.transaction(...calls, {}, async run => {
            await run(insert, ['a', 'same', 11]);
            waiting = result(second.applyMigration(...calls, [], { rulePolicy: policy([total], 2), targetVersion: 2 }));
            await blocked();
        });
        assert.equal((await waiting).refusal?.code, 'business_rule');
        assert.equal(await first.getSchemaStamp(...calls), 1);
        assert.equal((await first.exec(...calls, insert, ['b', 'same', 11])).changes, 1);
    });

    await t.test('a concurrent detail edit invalidates a decision on the former total', async t => {
        const { id, calls, first, second, blocked } = await pair(t, pool, [approval]);
        const stamp = '2026-01-03T08:30:00.000Z';
        await first.exec(...calls, 'INSERT INTO tasks(id, title, updated_at) VALUES (?, ?, ?)', ['x', 'pending', stamp]);
        let waiting;
        await first.transaction(...calls, {}, async run => {
            await run('INSERT INTO items(id, parent_id, cost) VALUES (?, ?, ?)', ['c', 'x', 11]);
            waiting = result(asWriter(id, { role: 'manager' }, reviewOf(parent, 'x', stamp), () =>
                second.exec(...calls, 'UPDATE tasks SET title = ? WHERE id = ?', ['approved', 'x'])));
            await blocked();
        });
        assert.equal((await waiting).refusal?.code, 'business_rule');
        const { rows } = await second.query(...calls, 'SELECT title, updated_at FROM tasks WHERE id=?', ['x']);
        assert.equal(rows[0].title, 'pending');
        assert.notEqual(rows[0].updated_at, stamp);
    });
});
