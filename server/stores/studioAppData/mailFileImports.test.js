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
const { makeMailFileImportStore, logKeep, LOG_KEEP_DEFAULT, MAIL_IMPORT_DDL, fileImportKey, STALE_IMPORT_MINUTES, LIVE_ATTEMPT_SECONDS } = require('./mailFileImports.mts');
const { HEARTBEAT_MS, startAttempt } = require('../../appStudio/mailboxFileImportAttempt.mts');
const { SYNC_STALE_MS } = require('./connectorSync');

const { pg, close } = usePglitePool();

before(async () => {
    await pg.exec(`CREATE TABLE studio_apps (id TEXT PRIMARY KEY);
        INSERT INTO studio_apps (id) VALUES ('app-1'), ('app-2'), ('a');
        CREATE TABLE studio_app_mail_file_imports (
        id BIGSERIAL PRIMARY KEY, app_id TEXT NOT NULL, connector_id TEXT NOT NULL, owner_user_id TEXT NOT NULL,
        file_name TEXT NOT NULL, outcome TEXT NOT NULL, rows_written INTEGER NOT NULL DEFAULT 0,
        problem_code TEXT, problem_message TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    // The columns added later, as schema.js runs them on a database that has the first version.
    for (const sql of MAIL_IMPORT_DDL) await pg.exec(sql);
});
after(close);
beforeEach(() => pg.exec('DELETE FROM studio_app_mail_file_imports; DELETE FROM studio_app_mail_import_rows'));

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

const REF = { messageId: 'm-1', attachmentId: 'att-1', threadKey: 't-1', size: 1234, format: 'xlsx' };

test('a large file is logged as importing with its progress, then with its outcome and counts', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    const id = await store.start('app-1', 'conn-1', 'owner-1', { file: 'list.xlsx', ref: REF, total: 310 });
    await store.progress(id, 120);
    let [row] = await store.list('app-1', 'conn-1', 5);
    assert.deepEqual([row.outcome, row.rows, row.counts], ['importing', 120, { total: 310 }]);
    await store.finish(id, { file: 'list.xlsx', outcome: 'imported', rows: 300, counts: { inserted: 12, updated: 38, unchanged: 250, folded: 7, emptyKeys: 3, removed: 2 } });
    [row] = await store.list('app-1', 'conn-1', 5);
    assert.deepEqual([row.outcome, row.rows, row.counts, row.canImportAgain], ['imported', 300,
        { total: 310, inserted: 12, updated: 38, unchanged: 250, removed: 2, folded: 7, emptyKeys: 3 }, false]);
});

test('the failures of the table\'s derive rules are kept with the counts of the file', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    const id = await store.start('app-1', 'conn-derive', 'owner-1', { file: 'rules.csv', ref: REF, total: 10 });
    await store.finish(id, { file: 'rules.csv', outcome: 'imported', rows: 10, counts: { inserted: 10, updated: 0, unchanged: 0, deriveErrors: 4 } });
    const [row] = await store.list('app-1', 'conn-derive', 1);
    assert.equal(row.counts.deriveErrors, 4);
    await store.record('app-1', 'conn-derive', 'owner-1', [{ file: 'small.csv', outcome: 'imported', rows: 2, counts: { total: 2, inserted: 2, deriveErrors: 1 } }]);
    assert.equal((await store.list('app-1', 'conn-derive', 1))[0].counts.deriveErrors, 1);
});

test('a sample of the derive failures (row, rule, field, reason) is kept with the entry, in shape and bounded', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    const sample = [
        { row: 12, rule: 'dr_speeds01', field: 'speeds', reason: 'the value is not a whole number' },
        { row: 40, rule: 'dr_code0001', field: null, reason: 'x'.repeat(500), extra: 'dropped' },
    ];
    const id = await store.start('app-1', 'conn-sample', 'owner-1', { file: 'rules.csv', ref: REF, total: 50 });
    await store.finish(id, { file: 'rules.csv', outcome: 'imported', rows: 50, counts: { inserted: 50, deriveErrors: 2, deriveFailures: sample } });
    const [row] = await store.list('app-1', 'conn-sample', 1);
    assert.deepEqual(row.counts.deriveFailures.map((f) => [f.row, f.rule, f.field, f.reason.length]), [[12, 'dr_speeds01', 'speeds', 31], [40, 'dr_code0001', null, 200]]);
    assert.equal('extra' in row.counts.deriveFailures[1], false, 'only the fields of a failure are kept');
    await store.record('app-1', 'conn-sample', 'owner-1', [{ file: 'clean.csv', outcome: 'imported', rows: 1, counts: { inserted: 1, deriveErrors: 0 } }]);
    assert.equal((await store.list('app-1', 'conn-sample', 1))[0].counts.deriveFailures, undefined, 'a file without failures has no sample');
});

test('the rows the row filter left out, and a sample of the rows it failed on (row, reason), are kept with the entry', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    const id = await store.start('app-1', 'conn-filter', 'owner-1', { file: 'list.csv', ref: REF, total: 40 });
    await store.finish(id, { file: 'list.csv', outcome: 'imported', rows: 12, counts: {
        inserted: 12, filtered: 28, filterErrors: 2, filterFailures: [{ row: 7, reason: 'x'.repeat(500), rule: 'dropped' }, { row: 9, reason: 'not a list' }],
    } });
    const [row] = await store.list('app-1', 'conn-filter', 1);
    assert.deepEqual([row.counts.filtered, row.counts.filterErrors], [28, 2]);
    assert.deepEqual(row.counts.filterFailures.map((f) => [f.row, f.reason.length, Object.keys(f).length]), [[7, 200, 2], [9, 10, 2]]);
    await store.record('app-1', 'conn-filter', 'owner-1', [imported('plain.csv')]);
    const [plain] = await store.list('app-1', 'conn-filter', 1);
    assert.equal(plain.counts, null, 'an import without a filter has no filter counts');
});

test('a skipped file with its attachment can be claimed for "Import again" once, by its own app and connector only', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    await store.record('app-1', 'conn-1', 'owner-1', [
        { file: 'big.xlsx', outcome: 'skipped', rows: 0, code: 'too_many_rows', message: 'Too many.', ref: REF },
        { file: 'old.xlsx', outcome: 'skipped', rows: 0, code: 'too_many_rows', message: 'Too many.' },
    ]);
    const [old, big] = await store.list('app-1', 'conn-1', 5);
    assert.deepEqual([big.canImportAgain, old.canImportAgain], [true, false], 'without the attachment reference there is nothing to fetch');
    assert.equal(big.limit, null);
    await store.record('app-1', 'conn-1', 'owner-1', [{ file: 'n.csv', outcome: 'skipped', rows: 0, code: 'too_many_rows', message: 'Too many.', limit: 100000, counts: { total: 312400 } }]);
    const [numbers] = await store.list('app-1', 'conn-1', 1);
    assert.deepEqual([numbers.limit, numbers.counts], [100000, { total: 312400 }]);
    assert.equal(await store.claimRetry('app-2', 'conn-1', big.id), null, 'another app');
    assert.equal(await store.claimRetry('app-1', 'conn-2', big.id), null, 'another connector');
    assert.deepEqual(await store.claimRetry('app-1', 'conn-1', big.id), { file: 'big.xlsx', ref: REF });
    assert.equal(await store.claimRetry('app-1', 'conn-1', big.id), null, 'a second claim');
    assert.equal((await store.list('app-1', 'conn-1', 5))[1].canImportAgain, false);
});

test('an import that stopped writing long ago shows as interrupted and can be imported again', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    const id = await store.start('app-1', 'conn-1', 'owner-1', { file: 'cut.csv', ref: REF, total: 10 });
    assert.equal(await store.claimRetry('app-1', 'conn-1', id), null, 'still running');
    await pg.query(`UPDATE studio_app_mail_file_imports SET updated_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [id]);
    const [row] = await store.list('app-1', 'conn-1', 5);
    assert.deepEqual([row.outcome, row.code, row.canImportAgain], ['skipped', 'interrupted', true]);
    assert.ok(await store.claimRetry('app-1', 'conn-1', id));
});

test('the files of some messages that the log has as imported are found by message, name and size', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    await store.record('app-1', 'conn-1', 'owner-1', [
        { ...imported('list.xlsx'), ref: REF },
        { file: 'other.csv', outcome: 'skipped', rows: 0, code: 'unreadable', message: 'x', ref: { ...REF, attachmentId: 'att-2' } },
    ]);
    await store.record('app-1', 'conn-2', 'owner-1', [{ ...imported('elsewhere.csv'), ref: REF }]);
    const id = await store.start('app-1', 'conn-1', 'owner-1', { file: 'running.csv', ref: REF, total: 10 });
    assert.ok(id);
    const found = await store.importedKeys('app-1', 'conn-1', ['m-1', 'm-9']);
    assert.deepEqual([...found], [fileImportKey('m-1', 'list.xlsx', 1234)], 'only imported files of this connector; skipped and running ones are not');
    assert.deepEqual([...await store.importedKeys('app-1', 'conn-1', [])], []);
});

test('a file is importing right now only while its importing entry is live, for its own connector, message, name and size', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    const file = { messageId: 'm-1', file: 'list.csv', size: 1234 };
    assert.equal(await store.importingNow('app-1', 'conn-1', file), false, 'nothing logged');
    const id = await store.start('app-1', 'conn-1', 'owner-1', { file: 'list.csv', ref: REF, total: 10 });
    assert.equal(await store.importingNow('app-1', 'conn-1', file), true);
    assert.equal(await store.importingNow('app-1', 'conn-2', file), false, 'another connector');
    assert.equal(await store.importingNow('app-1', 'conn-1', { ...file, size: 99 }), false, 'another size is another file');
    assert.equal(await store.importingNow('app-1', 'conn-1', { ...file, file: 'other.csv' }), false);
    await pg.query(`UPDATE studio_app_mail_file_imports SET updated_at = NOW() - make_interval(secs => $2) WHERE id = $1`, [id, LIVE_ATTEMPT_SECONDS + 15]);
    assert.equal(await store.importingNow('app-1', 'conn-1', file), false, 'an attempt silent past the liveness window is not running');
    const done = await store.start('app-1', 'conn-1', 'owner-1', { file: 'list.csv', ref: REF, total: 10 });
    await store.finish(done, { file: 'list.csv', outcome: 'imported', rows: 10 });
    assert.equal(await store.importingNow('app-1', 'conn-1', file), false, 'a finished attempt is not running');
});

test('an entry of a file that was handled again later is no longer offered for "Import again", nor claimed', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    const failed = { file: 'list.csv', outcome: 'skipped', rows: 0, code: 'import_failed', message: 'Stopped.', ref: REF };
    await store.record('app-1', 'conn-1', 'owner-1', [failed]);
    const [old] = await store.list('app-1', 'conn-1', 5);
    assert.equal(old.canImportAgain, true);
    // The next sync brings the same file in by itself.
    await store.record('app-1', 'conn-1', 'owner-1', [{ ...imported('list.csv', 3), ref: REF }]);
    const [, again] = await store.list('app-1', 'conn-1', 5);
    assert.equal(again.canImportAgain, false, 'the newer entry says what happened to the file');
    assert.equal(await store.retryable('app-1', 'conn-1', old.id), null);
    assert.equal(await store.claimRetry('app-1', 'conn-1', old.id), null, 'importing it again would add its rows twice');
});

test('an entry of a file on its way in again cannot be claimed, and the newest entry of a file is the one offered', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    await store.record('app-1', 'conn-1', 'owner-1', [{ file: 'list.csv', outcome: 'skipped', rows: 0, code: 'import_failed', message: 'Stopped.', ref: REF }]);
    const [old] = await store.list('app-1', 'conn-1', 5);
    const running = await store.start('app-1', 'conn-1', 'owner-1', { file: 'list.csv', ref: REF, total: 10 });
    assert.equal(await store.claimRetry('app-1', 'conn-1', old.id), null, 'a sync is importing the file right now');
    await store.finish(running, { file: 'list.csv', outcome: 'skipped', rows: 0, code: 'import_failed', message: 'Stopped.', ref: REF });
    const [newest, first] = await store.list('app-1', 'conn-1', 5);
    assert.deepEqual([newest.canImportAgain, first.canImportAgain], [true, false]);
    assert.deepEqual(await store.retryable('app-1', 'conn-1', newest.id), { file: 'list.csv', ref: REF }, 'a look that claims nothing');
    assert.deepEqual(await store.claimRetry('app-1', 'conn-1', newest.id), { file: 'list.csv', ref: REF });
});

test('rows of an unfinished attempt are found for the next attempt of the same file, never those of one still running', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    const stopped = await store.start('app-1', 'conn-1', 'owner-1', { file: 'list.csv', ref: REF, total: 10 });
    await pg.query(`UPDATE studio_app_mail_file_imports SET updated_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [stopped]);
    const running = await store.start('app-1', 'conn-1', 'owner-1', { file: 'list.csv', ref: REF, total: 10 });
    await store.addRows('app-1', 'conn-1', 'tbl-1', ['s1', 's2'], { attempt: stopped, fileRef: 'm-1/list.csv' });
    await store.addRows('app-1', 'conn-1', 'tbl-1', ['r1'], { attempt: running, fileRef: 'm-1/list.csv' });
    await store.addRows('app-1', 'conn-1', 'tbl-1', ['o1'], { attempt: stopped, fileRef: 'm-2/other.csv' });
    await store.addRows('app-1', 'conn-1', 'tbl-1', ['d1']);
    assert.deepEqual((await store.earlierAttemptRows('app-1', 'conn-1', 'm-1/list.csv', 'new')).sort(), ['s1', 's2'], 'the running attempt is left alone');
    assert.deepEqual(await store.earlierAttemptRows('app-1', 'conn-1', 'm-1/list.csv', stopped), [], 'its own rows are not earlier ones, nor those of the running one');
    await store.settleAttempts('app-1', 'conn-1', 'm-1/list.csv', true);
    assert.deepEqual(await store.earlierAttemptRows('app-1', 'conn-1', 'm-1/list.csv', 'new'), []);
    assert.deepEqual((await store.rowIds('app-1', 'conn-1', 'tbl-1')).sort(), ['d1', 'o1', 'r1', 's1', 's2'], 'kept, untagged');
    await store.settleAttempts('app-1', 'conn-1', 'm-2/other.csv', false);
    assert.deepEqual((await store.rowIds('app-1', 'conn-1', 'tbl-1')).sort(), ['d1', 'r1', 's1', 's2'], 'or left');
});

test('the file reference an attempt tags its rows with is text the database stores', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    const target = (file, size) => ({ app: { id: 'app-1', userId: 'owner-1' }, connectorId: 'conn-1', file, ref: { ...REF, size } });
    const seams = { importLog: store, deleteRows: async () => {}, now: () => 0, keepClaim: null };
    const first = await startAttempt(target('list.xlsx', 1234), 10, seams);
    await store.addRows('app-1', 'conn-1', 'tbl-1', ['f1', 'f2'], { attempt: first.entryId, fileRef: first.fileRef });
    await pg.query(`UPDATE studio_app_mail_file_imports SET updated_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [first.entryId]);
    const again = await startAttempt(target('list.xlsx', 1234), 10, seams);
    assert.equal(again.fileRef, first.fileRef, 'the same file, the same reference');
    assert.deepEqual((await store.earlierAttemptRows('app-1', 'conn-1', again.fileRef, again.entryId)).sort(), ['f1', 'f2']);
    // The parts cannot run into each other: a name that ends where another's size begins is another file.
    const refs = [target('list.xlsx', 1234), target('list.xlsx1', 234), target('other.xlsx', 1234)].map((t) => startAttempt(t, 1, { ...seams, importLog: null }));
    assert.equal(new Set((await Promise.all(refs)).map((a) => a.fileRef)).size, 3);
});

/** An attempt at m-1/list.csv whose entry last wrote `secondsAgo` ago, with rows tagged with it. */
async function attemptLastSeen(store, secondsAgo, rows) {
    const id = await store.start('app-1', 'conn-1', 'owner-1', { file: 'list.csv', ref: REF, total: 10 });
    await pg.query(`UPDATE studio_app_mail_file_imports SET updated_at = NOW() - make_interval(secs => $2) WHERE id = $1`, [id, secondsAgo]);
    await store.addRows('app-1', 'conn-1', 'tbl-1', rows, { attempt: id, fileRef: 'm-1/list.csv' });
    return id;
}

test('an attempt killed by a crash a few minutes ago is seen as dead by the next sync, well inside the 15-minute sync lease', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    // The server stopped 5 minutes after the crashed attempt's last write; the sync lease (15 min,
    // from the sync's start) let the next sync in, which now imports the same file again.
    await attemptLastSeen(store, 5 * 60, ['c1', 'c2']);
    assert.ok(5 * 60 < STALE_IMPORT_MINUTES * 60 && 5 * 60 > LIVE_ATTEMPT_SECONDS);
    assert.deepEqual((await store.earlierAttemptRows('app-1', 'conn-1', 'm-1/list.csv', 'new')).sort(), ['c1', 'c2'], 'the crashed rows are removed before the file goes in whole');
});

test('an attempt counts as running while its heartbeat is inside the liveness window, and as dead past it', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    await attemptLastSeen(store, Math.round(HEARTBEAT_MS / 1000), ['live1']);
    await attemptLastSeen(store, LIVE_ATTEMPT_SECONDS - 15, ['late1']);
    await attemptLastSeen(store, LIVE_ATTEMPT_SECONDS + 15, ['dead1']);
    assert.deepEqual(await store.earlierAttemptRows('app-1', 'conn-1', 'm-1/list.csv', 'new'), ['dead1'], 'a running attempt is never touched');
});

test('a finished file settles its own rows and those of dead attempts, never those of another attempt still running', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    await attemptLastSeen(store, LIVE_ATTEMPT_SECONDS + 60, ['dead1']);
    const other = await attemptLastSeen(store, 0, ['other1']);
    const mine = await attemptLastSeen(store, 0, ['mine1']);
    await store.settleAttempts('app-1', 'conn-1', 'm-1/list.csv', true, mine);
    assert.deepEqual((await store.rowIds('app-1', 'conn-1', 'tbl-1')).sort(), ['dead1', 'mine1', 'other1'], 'kept');
    // The other attempt is cut off after all: its rows are still tagged, so the next attempt removes them.
    await pg.query(`UPDATE studio_app_mail_file_imports SET updated_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [other]);
    assert.deepEqual(await store.earlierAttemptRows('app-1', 'conn-1', 'm-1/list.csv', 'new'), ['other1']);
});

test('a finished file that keeps no ledger lets go of its own and dead attempts\' rows only', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    await attemptLastSeen(store, LIVE_ATTEMPT_SECONDS + 60, ['dead1']);
    await attemptLastSeen(store, 0, ['other1']);
    const mine = await attemptLastSeen(store, 0, ['mine1']);
    await store.settleAttempts('app-1', 'conn-1', 'm-1/list.csv', false, mine);
    assert.deepEqual(await store.rowIds('app-1', 'conn-1', 'tbl-1'), ['other1'], 'the running attempt\'s row stays tagged in the ledger');
});

test('the liveness window sits well above the heartbeat and well below the sync lease', () => {
    assert.ok(LIVE_ATTEMPT_SECONDS * 1000 >= 3 * HEARTBEAT_MS, 'a beat or two may be late without the attempt looking dead');
    assert.ok(LIVE_ATTEMPT_SECONDS * 1000 * 4 <= SYNC_STALE_MS, 'a crashed attempt is dead long before the next sync can claim the connector');
});

test('the row ledger keeps the ids a connector inserted, per table, and forgets the ones dropped', async () => {
    const store = makeMailFileImportStore(db, { keep: () => 0 });
    await store.addRows('app-1', 'conn-1', 'tbl-1', ['r1', 'r2', 'r3']);
    await store.addRows('app-1', 'conn-1', 'tbl-1', ['r3']);
    await store.addRows('app-1', 'conn-2', 'tbl-1', ['x1']);
    assert.deepEqual((await store.rowIds('app-1', 'conn-1', 'tbl-1')).sort(), ['r1', 'r2', 'r3']);
    await store.dropRows('app-1', 'conn-1', ['r1', 'x1']);
    assert.deepEqual((await store.rowIds('app-1', 'conn-1', 'tbl-1')).sort(), ['r2', 'r3']);
    assert.deepEqual(await store.rowIds('app-1', 'conn-2', 'tbl-1'), ['x1']);
});
