'use strict';

/**
 * "Import now" (mailboxFileImportNow.mts): the newest matching file in the mailbox is imported
 * even when a sync stored its mail before, never twice, and never beside an attempt at the same
 * file. The mailbox, the import log and the table write are injected; the candidates, the format
 * checks, the reader and the writer are the real ones.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/mailboxFileImportNow.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { importNow, newestCandidate } = require('./mailboxFileImportNow.mts');
const { fileImportKey } = require('../stores/studioAppData/mailFileImports.mts');

const app = { id: 'app-1', userId: 'owner-1', organizationId: 'org-1' };
const MESSAGES = { id: 'tbl_msgs01', key: 'messages', fields: [{ key: 'provider_message_id', type: 'text', unique: true }] };
const LINES = { id: 'tbl_line01', key: 'lines', name: 'Lines', fields: [{ key: 'article', name: 'Article', type: 'text' }, { key: 'quantity', name: 'Quantity', type: 'number' }] };
const MODEL = { tables: [MESSAGES, LINES] };
const CONNECTOR = {
    id: 'conn_now001', kind: 'mailbox', provider: 'gmail',
    sync: { tableId: MESSAGES.id, mode: 'upsert', keyField: 'provider_message_id' },
    fileImport: { tableId: LINES.id, fileTypes: ['csv'] },
};
const BYTES = { 'tok-old': Buffer.from('Article;Quantity\nOLD-1;1\n'), 'tok-new': Buffer.from('Article;Quantity\nNEW-1;5\nNEW-2;6\n') };

const message = (id, receivedAt) => ({ provider_message_id: id, received_at: receivedAt });
const file = (messageId, name, token) => ({ provider_message_id: messageId, filename: name, size: BYTES[token].length, file: { messageId, attachmentId: token } });

/** A mailbox with an older and a newer list (listed oldest first), whose mail is stored already. */
function seams({ stored = ['m-old', 'm-new'], imported = [], live = false, grains, tableRows = 1 } = {}) {
    const seen = { runs: [], fetched: [], writes: [], logged: [], finished: [] };
    const listed = grains || [
        { rows: [message('m-old', '2026-12-01T08:00:00Z'), message('m-new', '2026-12-05T08:00:00Z')] },
        { rows: [file('m-old', 'list-old.csv', 'tok-old'), file('m-new', 'list-new.csv', 'tok-new')] },
    ];
    return {
        seen,
        runConnector: async (connector, ctx) => { seen.runs.push(ctx); return { grains: listed }; },
        resolveMailboxIdentity: async () => ({ provider: 'gmail', tokens: {}, onRefresh: null, mailbox: {} }),
        getAttachmentBytes: async ({ attachmentId }) => { seen.fetched.push(attachmentId); return { buffer: BYTES[attachmentId] }; },
        scanBuffer: async () => ({ clean: true }),
        writeRecordBatch: async (_a, _m, _t, rows) => { seen.writes.push(...rows); return rows.map((_, i) => `rec_${seen.writes.length}_${i}`); },
        compileKeyIndex: (_t, _c, keys) => ({ sql: 'SELECT', params: keys }),
        // The look at whether the table holds any row (`tableRows`), else the key lookup of the stored mail.
        query: async (_o, _a, sql, keys) => (sql.startsWith('SELECT 1 AS one FROM')
            ? { rows: tableRows ? [{ one: 1 }] : [] }
            : { rows: keys.filter((k) => stored.includes(k)).map((k) => ({ id: `rec_${k}`, k })) }),
        importedKeys: async (_a, connectorId, ids) => {
            assert.equal(connectorId, CONNECTOR.id);
            return new Set(imported.filter((f) => ids.includes(f.messageId)).map((f) => fileImportKey(f.messageId, f.file, f.size)));
        },
        importingNow: async () => live,
        recordFileImports: async (_a, _c, entries) => { seen.logged.push(...entries); },
        finishFileImport: async (id, entry) => { seen.finished.push([id, entry]); },
        tableRoom: async () => ({ rows: 0, cap: 0 }),
        ensureKeyIndex: async () => ({ created: null, dropped: [] }),
        deleteRows: async () => 0,
        importLog: null,
        env: {},
    };
}

test('the newest file is the one whose mail came last, whatever order the provider listed it in', () => {
    const c = (messageId) => ({ messageId, name: `${messageId}.csv` });
    const grains = [{ rows: [message('a', '2026-12-01T00:00:00Z'), message('b', '2026-12-03T00:00:00Z'), message('c', '')] }];
    assert.equal(newestCandidate(grains, {}, [c('a'), c('b'), c('c')]).messageId, 'b');
    assert.equal(newestCandidate([{ rows: [] }], {}, [c('x'), c('y')]).messageId, 'x', 'without received times the provider order stands');
    // A threaded connector: the messages are the grain under the conversations.
    const threaded = [{ rows: [] }, { rows: [message('a', '2026-12-04T00:00:00Z'), message('b', '2026-12-02T00:00:00Z')] }];
    assert.equal(newestCandidate(threaded, { groupIntoThreads: true }, [c('b'), c('a')]).messageId, 'a');
    assert.equal(newestCandidate(grains, {}, []), null);
});

test('a file whose mail a sync stored before the import was switched on is imported now, with its log entry', async () => {
    const d = seams();
    const start = await importNow(app, MODEL, CONNECTOR, d);
    assert.deepEqual([start.outcome, start.file], ['started', 'list-new.csv']);
    const result = await start.done;
    assert.equal(result.rows, 2);
    assert.deepEqual(d.seen.runs[0].systemArgs, {}, 'no watermark: the whole look-back window');
    assert.equal(d.seen.runs[0].viewerId, app.userId);
    assert.deepEqual(d.seen.fetched, ['tok-new'], 'only the newest file');
    assert.deepEqual(d.seen.writes.map((r) => r.article), ['NEW-1', 'NEW-2']);
    assert.deepEqual(d.seen.logged.map((e) => [e.file, e.outcome, e.rows, e.ref.messageId]), [['list-new.csv', 'imported', 2, 'm-new']]);
});

test('no matching file, a file already imported, and a file the next sync imports are answered without importing', async () => {
    const none = seams({ grains: [{ rows: [] }, { rows: [{ ...file('m-new', 'notes.txt', 'tok-new') }] }] });
    assert.deepEqual(await importNow(app, MODEL, CONNECTOR, none), { outcome: 'none', code: 'no_matching_file' });

    const newest = { messageId: 'm-new', file: 'list-new.csv', size: BYTES['tok-new'].length };
    const twice = seams({ imported: [newest] });
    assert.deepEqual(await importNow(app, MODEL, CONNECTOR, twice), { outcome: 'none', code: 'already_imported', file: 'list-new.csv' });

    const unsynced = seams({ stored: ['m-old'] });
    assert.deepEqual(await importNow(app, MODEL, CONNECTOR, unsynced), { outcome: 'none', code: 'sync_imports', file: 'list-new.csv' });

    for (const d of [none, twice, unsynced]) assert.deepEqual([d.seen.fetched, d.seen.writes, d.seen.logged], [[], [], []]);
});

test('a file the log has as imported is imported again when the table holds no row at all (it was emptied)', async () => {
    const newest = { messageId: 'm-new', file: 'list-new.csv', size: BYTES['tok-new'].length };
    const emptied = seams({ imported: [newest], tableRows: 0 });
    const start = await importNow(app, MODEL, CONNECTOR, emptied);
    assert.equal(start.outcome, 'started', 'never "in the table already" for a table without rows');
    assert.equal((await start.done).rows, 2);
    assert.deepEqual(emptied.seen.writes.map((r) => r.article), ['NEW-1', 'NEW-2']);
});

test('an attempt at the same file that is running leaves it alone, and two clicks start one import', async () => {
    const busy = seams({ live: true });
    assert.deepEqual(await importNow(app, MODEL, CONNECTOR, busy), { outcome: 'running', file: 'list-new.csv' });
    assert.deepEqual(busy.seen.fetched, []);

    const d = seams();
    const [first, second] = await Promise.all([importNow(app, MODEL, CONNECTOR, d), importNow(app, MODEL, CONNECTOR, d)]);
    assert.deepEqual([first.outcome, second.outcome].sort(), ['running', 'started']);
    await (first.done || second.done);
    assert.deepEqual(d.seen.fetched, ['tok-new']);
    const after = await importNow(app, MODEL, CONNECTOR, d);
    assert.equal(after.outcome, 'started', 'once the import is done, the guard lets go');
    await after.done;
});

test('a file that will not import is a skipped log entry; an import that stops is logged and thrown', async () => {
    const d = seams();
    d.scanBuffer = async () => ({ clean: false });
    const skipped = await (await importNow(app, MODEL, CONNECTOR, d)).done;
    assert.deepEqual([skipped.file, skipped.code], ['list-new.csv', 'malware']);
    assert.deepEqual(d.seen.logged.map((e) => [e.file, e.outcome, e.code]), [['list-new.csv', 'skipped', 'malware']]);

    const broken = seams();
    broken.writeRecordBatch = async () => { throw new Error('database away'); };
    const start = await importNow(app, MODEL, CONNECTOR, broken);
    await assert.rejects(start.done, /database away/);
    assert.deepEqual(broken.seen.logged.map((e) => [e.file, e.outcome, e.code]), [['list-new.csv', 'skipped', 'import_failed']]);
});

test('a connector without a file import or without its table is refused before the mailbox is read', async () => {
    const d = seams();
    await assert.rejects(importNow(app, MODEL, { ...CONNECTOR, fileImport: undefined }, d), (e) => e.status === 400 && e.code === 'no_file_import');
    await assert.rejects(importNow(app, MODEL, { ...CONNECTOR, fileImport: { tableId: 'tbl_gone00' } }, d), (e) => e.status === 409 && e.code === 'table_missing');
    assert.equal(d.seen.runs.length, 0);
});

test('a log that cannot be read imports nothing', async () => {
    const d = seams();
    d.importedKeys = async () => { throw new Error('log away'); };
    await assert.rejects(importNow(app, MODEL, CONNECTOR, d), /log away/);
    assert.deepEqual(d.seen.fetched, []);
});
