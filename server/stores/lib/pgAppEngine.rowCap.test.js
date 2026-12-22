/**
 * The row cap of one statement belongs to the engine's config. App Studio passes its own settings
 * (the larger of the screen and export caps); every other engine on this code, the automation
 * datatables among them, keeps 10000 whatever those settings say, because its raw reads go to the
 * model and to published pages.
 *
 * Harness: @electric-sql/pglite behind the node-pg shaped adapter the other engine tests use.
 *
 * Run: node --test stores/lib/pgAppEngine.rowCap.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { createPgAppEngine } = require('./pgAppEngine');
const { engineRowCap } = require('./appEngineLimits.mts');
const { pgliteQuery } = require('../../testUtils/pglitePool');

const OWNER = 'owner-cap';
const SCOPE = 'scope-11111111-aaaa-4aaa-8aaa-111111111111';
const MANY_ROWS = 'SELECT g AS n FROM generate_series(1, 10005) AS g';

let pg = null;
const rawQuery = (sql, params) => pgliteQuery(pg)(sql, params);

/** An engine shaped like the automation datatables: its own access check, no row cap of its own. */
function engineWith(extra = {}) {
    return createPgAppEngine({
        runQuery: rawQuery,
        getClient: async () => ({ query: rawQuery, release: () => {} }),
        logPrefix: 'CapDB',
        entityLabel: 'Cap DB',
        schemaFor: (id) => 'cap_' + id,
        assertAccess: async () => {},
        ...extra,
    });
}

/** Run `fn` with the App Studio caps set, then put them back. */
async function withStudioCaps(env, fn) {
    const keys = Object.keys(env);
    const old = keys.map((k) => process.env[k]);
    Object.assign(process.env, env);
    try {
        return await fn();
    } finally {
        keys.forEach((k, i) => { if (old[i] === undefined) delete process.env[k]; else process.env[k] = old[i]; });
    }
}

test('(setup) an in-memory Postgres', async () => {
    const { newPglite } = require('../../testUtils/pgliteTemplate');
    pg = newPglite();
});

test.after(async () => { if (pg) await pg.close(); });

test('a deletion receipt is complete or the transaction rolls back', async () => {
    const engine = engineWith({ rowCap: () => 1 });
    await engine.exec(OWNER, SCOPE, 'CREATE TABLE purge_files (id TEXT PRIMARY KEY)');
    await engine.exec(OWNER, SCOPE, "INSERT INTO purge_files VALUES ('a'), ('b')");
    const deletion = { sql: 'DELETE FROM purge_files RETURNING id', returnDeleted: true };
    await assert.rejects(engine.batch(OWNER, SCOPE, [deletion]), /row cap/);
    const [result] = await engine.batch(OWNER, SCOPE, [{ ...deletion, sql: "DELETE FROM purge_files WHERE id = 'a' RETURNING id" }]);
    assert.equal(result.changes, 1);
    assert.deepEqual(result.rows, [{ id: 'a' }]);
});

test('a Postgres purge commits attachment IDs with the row deletion', async () => {
    const { CREATE_OUTBOX, OUTBOX } = require('./retentionAttachmentOutbox.mts');
    const engine = engineWith();
    await engine.exec(OWNER, SCOPE, 'CREATE TABLE retention_files (id TEXT PRIMARY KEY, file JSONB)');
    await engine.exec(OWNER, SCOPE, 'INSERT INTO retention_files (id, file) VALUES (?, ?::jsonb)', [
        'r', JSON.stringify({ kind: 'studio_attachment', fileId: 'ledger-file' }),
    ]);
    const statements = [
        { sql: CREATE_OUTBOX },
        { sql: 'DELETE FROM retention_files RETURNING file', returnDeleted: true, retentionFileFields: ['file'] },
    ];
    await assert.rejects(engine.batch(OWNER, SCOPE, [...statements, { sql: 'SELECT * FROM unresolved_table' }]));
    assert.equal((await engine.query(OWNER, SCOPE, 'SELECT id FROM retention_files')).rows.length, 1);
    const [, deleted] = await engine.batch(OWNER, SCOPE, statements);
    assert.deepEqual(deleted, { changes: 1 });
    assert.deepEqual((await engine.query(OWNER, SCOPE, `SELECT id FROM ${OUTBOX}`)).rows, [{ id: 'ledger-file' }]);
});

test('an engine without a row cap of its own hands back 10000 rows, whatever the App Studio caps say', async () => {
    const engine = engineWith();
    for (const env of [{}, { STUDIO_APP_MAX_RESULT_ROWS: '0' }, { STUDIO_APP_EXPORT_MAX_ROWS: '0' }, { STUDIO_APP_MAX_RESULT_ROWS: '50000' }]) {
        await withStudioCaps(env, async () => {
            const res = await engine.query(OWNER, SCOPE, MANY_ROWS);
            assert.strictEqual(res.rows.length, 10_000, JSON.stringify(env));
            assert.strictEqual(res.truncated, true);
            const [batched] = await engine.batch(OWNER, SCOPE, [{ sql: MANY_ROWS }]);
            assert.strictEqual(batched.rows.length, 10_000, JSON.stringify(env));
        });
    }
});

test('an engine given the App Studio cap follows its settings, and 0 lifts it', async () => {
    const engine = engineWith({ rowCap: () => engineRowCap() });
    await withStudioCaps({ STUDIO_APP_MAX_RESULT_ROWS: '3', STUDIO_APP_EXPORT_MAX_ROWS: '2' }, async () => {
        const res = await engine.query(OWNER, SCOPE, MANY_ROWS);
        assert.strictEqual(res.rows.length, 4, 'the larger cap plus the one probe row');
        assert.strictEqual(res.truncated, true);
    });
    await withStudioCaps({ STUDIO_APP_MAX_RESULT_ROWS: '0' }, async () => {
        const res = await engine.query(OWNER, SCOPE, MANY_ROWS);
        assert.strictEqual(res.rows.length, 10_005);
        assert.strictEqual(res.truncated, false);
    });
});
