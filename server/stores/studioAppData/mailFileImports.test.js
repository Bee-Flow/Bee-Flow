'use strict';

/**
 * The import log store (mailFileImports.mts) against a real Postgres (@electric-sql/pglite):
 * what an entry writes, how the newest N rows of one connector are kept, and what a read
 * returns.
 *
 * Run: cd server && node --test stores/studioAppData/mailFileImports.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../../testUtils/pglitePool');
const { makeMailFileImportStore, logKeep, LOG_KEEP_DEFAULT } = require('./mailFileImports.mts');

const { pg, close } = usePglitePool();

before(() => pg.exec(`CREATE TABLE studio_app_mail_file_imports (
    id BIGSERIAL PRIMARY KEY, app_id TEXT NOT NULL, connector_id TEXT NOT NULL, owner_user_id TEXT NOT NULL,
    file_name TEXT NOT NULL, outcome TEXT NOT NULL, rows_written INTEGER NOT NULL DEFAULT 0,
    problem_code TEXT, problem_message TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`));
after(close);
beforeEach(() => pg.exec('DELETE FROM studio_app_mail_file_imports'));

const db = { query: (sql, params) => pg.query(sql, params) };
const imported = (file, rows = 1) => ({ file, outcome: 'imported', rows });

test('imported and skipped files are written and read back newest first', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    await store.record('app-1', 'conn-1', 'owner-1', [
        imported('a.xlsx', 4),
        { file: 'b.csv', outcome: 'skipped', rows: 0, code: 'header_missing', message: 'No header row.' },
    ]);
    const rows = await store.list('app-1', 'conn-1', 10);
    assert.deepEqual(rows.map((r) => [r.file, r.outcome, r.rows, r.code, r.message]), [
        ['b.csv', 'skipped', 0, 'header_missing', 'No header row.'],
        ['a.xlsx', 'imported', 4, null, null],
    ]);
    assert.match(String(rows[0].at), /^\d{4}-\d\d-\d\dT/);
});

test('only the newest N rows of a connector are kept, and other connectors and apps are left alone', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 3 });
    await store.record('app-1', 'conn-2', 'owner-1', [imported('other.csv')]);
    await store.record('app-2', 'conn-1', 'owner-2', [imported('elsewhere.csv')]);
    await store.record('app-1', 'conn-1', 'owner-1', [1, 2].map((n) => imported(`f${n}.csv`)));
    await store.record('app-1', 'conn-1', 'owner-1', [3, 4, 5].map((n) => imported(`f${n}.csv`)));
    assert.deepEqual((await store.list('app-1', 'conn-1', 10)).map((r) => r.file), ['f5.csv', 'f4.csv', 'f3.csv']);
    assert.equal((await store.list('app-1', 'conn-2', 10)).length, 1);
    assert.equal((await store.list('app-2', 'conn-1', 10)).length, 1);
});

test('0 keeps everything, an empty run writes nothing, and a read honours its limit', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    await store.record('app-1', 'conn-1', 'owner-1', []);
    assert.equal((await store.list('app-1', 'conn-1', 10)).length, 0);
    await store.record('app-1', 'conn-1', 'owner-1', [1, 2, 3, 4].map((n) => imported(`f${n}.csv`)));
    assert.equal((await store.list('app-1', 'conn-1', 10)).length, 4);
    assert.deepEqual((await store.list('app-1', 'conn-1', 2)).map((r) => r.file), ['f4.csv', 'f3.csv']);
});

test('a long name and message are cut before they are stored', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    await store.record('a', 'c', 'o', [{ file: 'x'.repeat(400), outcome: 'skipped', rows: 0, code: 'unreadable', message: 'y'.repeat(900) }]);
    const [row] = await store.list('a', 'c', 1);
    assert.equal(row.file.length, 255);
    assert.equal(row.message?.length, 300);
});

test('the keep setting is an env tunable: 200 by default, 0 unlimited', () => {
    const before = process.env.STUDIO_MAIL_IMPORT_LOG_KEEP;
    try {
        delete process.env.STUDIO_MAIL_IMPORT_LOG_KEEP;
        assert.equal(logKeep(), LOG_KEEP_DEFAULT);
        process.env.STUDIO_MAIL_IMPORT_LOG_KEEP = '0';
        assert.equal(logKeep(), 0);
        process.env.STUDIO_MAIL_IMPORT_LOG_KEEP = '50';
        assert.equal(logKeep(), 50);
    } finally {
        if (before === undefined) delete process.env.STUDIO_MAIL_IMPORT_LOG_KEEP; else process.env.STUDIO_MAIL_IMPORT_LOG_KEEP = before;
    }
});
