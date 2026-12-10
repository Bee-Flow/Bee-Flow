'use strict';

/**
 * A mailbox connector's file import against real files: an .xlsx made with the
 * spreadsheet library the server reads with, and plain CSV / JSON bytes. The mailbox,
 * the malware scan and the table write are the injected seams; the format checks,
 * the reader and the column mapping are the real ones.
 *
 * Run: cd server && node --test appStudio/mailboxFileImportRun.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('@e965/xlsx');

const { runFileImport, importCaps, GIVE_UP_AFTER } = require('./mailboxFileImportRun.mts');
const { previewFileImport } = require('./mailboxFileImportPreview.mts');
const { fileImportKey } = require('../stores/studioAppData/mailFileImports.mts');

const app = { id: 'app-1', userId: 'owner-1', organizationId: 'org-1' };
const MESSAGES = { id: 'tbl_msgs01', key: 'messages', fields: [{ key: 'provider_message_id', type: 'text', unique: true }] };
const ORDERS = { id: 'tbl_ordr01', key: 'orders', name: 'Orders', fields: [
    { key: 'article', name: 'Article', type: 'text' },
    { key: 'quantity', name: 'Quantity', type: 'number' },
    { key: 'source', name: 'Source file', type: 'text' },
] };
const MODEL = { tables: [MESSAGES, ORDERS] };

function xlsx(rows, sheetName = 'Sheet1') {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheetName);
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

const FILES = {
    'tok-xlsx': xlsx([['Article', 'Quantity', 'Remarks'], ['A-100', 12, 'rush'], ['B-200', 3, '']]),
    'tok-csv': Buffer.from('Article;Quantity\nC-300;7\n'),
    'tok-json': Buffer.from(JSON.stringify({ lines: [{ Article: 'D-400', Quantity: 2 }] })),
    'tok-fake': Buffer.from('not a workbook at all'),
    'tok-nomatch': Buffer.from('Colour;Size\nred;L\n'),
};

/** @param {string} messageId @param {string} name @param {string} token */
const att = (messageId, name, token, size = 100) => ({
    provider_message_id: messageId, filename: name, size, file: { messageId, attachmentId: token },
});

function mailbox(fileImport = {}) {
    return {
        id: 'conn_aa11bb', kind: 'mailbox', provider: 'outlook',
        sync: { tableId: MESSAGES.id, mode: 'upsert', keyField: 'provider_message_id', retentionDays: 30 },
        fileImport: { tableId: ORDERS.id, fileNameField: 'source', ...fileImport },
    };
}

/** The seams: `stored` message ids already in the messages table, `failing` tokens the provider refuses. */
function deps({ stored = [], failing = {}, env = {} } = {}) {
    const log = { writes: [], fetched: [], scanned: 0, identities: 0, logged: [] };
    return {
        log,
        resolveMailboxIdentity: async (connector, { viewerId }) => {
            log.identities += 1;
            assert.equal(viewerId, app.userId, 'the import reads the mailbox as the owner, like the sync');
            return { provider: connector.provider, tokens: {}, onRefresh: null, mailbox: { address: 'orders@example.test' } };
        },
        getAttachmentBytes: async ({ attachmentId, maxBytes }) => {
            log.fetched.push(attachmentId);
            if (failing[attachmentId]) throw failing[attachmentId];
            const buffer = FILES[attachmentId];
            if (buffer.length > maxBytes) throw Object.assign(new Error('too big'), { status: 413 });
            return { buffer };
        },
        scanBuffer: async (buffer) => { log.scanned += 1; return { clean: !buffer.toString('latin1').includes('EICAR') }; },
        writeRecordBatch: async (_a, _m, table, rows) => { log.writes.push({ table: table.id, rows }); return rows.map((_, i) => `rec_${i}`); },
        compileKeyIndex: (_t, column, keys) => { assert.equal(column, 'provider_message_id'); return { sql: 'SELECT', params: keys }; },
        // Whether the import's table holds a row (it does once a write went in), else the key lookup of the stored mail.
        query: async (_o, _a, sql, keys) => (sql.startsWith('SELECT 1 AS one FROM')
            ? { rows: log.writes.some((w) => w.rows.length) ? [{ one: 1 }] : [] }
            : { rows: keys.filter((k) => stored.includes(k)).map((k) => ({ id: `rec_${k}`, k })) }),
        recordFileImports: async (a, connectorId, entries) => { log.logged.push({ appId: a.id, connectorId, entries }); },
        // The files the import log has as imported, from what this test logged (the store's query, in memory).
        importedKeys: async (_a, _c, messageIds) => new Set(log.logged.flatMap((l) => l.entries)
            .filter((e) => e.outcome === 'imported' && e.ref && messageIds.includes(e.ref.messageId))
            .map((e) => fileImportKey(e.ref.messageId, e.file, e.ref.size))),
        tableRoom: async () => ({ rows: 0, cap: 0 }),
        ensureKeyIndex: async () => ({ created: null, dropped: [] }),
        deleteRows: async (_a, _t, ids) => { log.deleted = [...(log.deleted || []), ...ids]; return ids.length; },
        importLog: null,
        env,
    };
}

const grains = (...attachments) => [{ rows: [] }, { rows: attachments }];

test('the files of new mail land in the table, mapped by name, with the file name beside each row', async () => {
    const d = deps();
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox(), deps: d },
        grains(att('m1', 'Orders.xlsx', 'tok-xlsx'), att('m2', 'prices.csv', 'tok-csv'), att('m3', 'lines.json', 'tok-json')));
    assert.deepEqual(summary, { files: 3, imported: 3, rows: 4, problems: [] });
    assert.deepEqual(d.log.writes.map((w) => w.table), [ORDERS.id, ORDERS.id, ORDERS.id]);
    assert.deepEqual(d.log.writes.flatMap((w) => w.rows), [
        { source: 'Orders.xlsx', article: 'A-100', quantity: 12 },
        { source: 'Orders.xlsx', article: 'B-200', quantity: 3 },
        { source: 'prices.csv', article: 'C-300', quantity: 7 },
        { source: 'lines.json', article: 'D-400', quantity: 2 },
    ]);
    assert.equal(d.log.scanned, 3, 'every file is scanned before it is read');
    assert.equal(d.log.identities, 1);
});

test('mail that is already in the messages table is not imported again', async () => {
    const d = deps({ stored: ['m1'] });
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox(), deps: d },
        grains(att('m1', 'Orders.xlsx', 'tok-xlsx'), att('m2', 'prices.csv', 'tok-csv')));
    assert.deepEqual(summary, { files: 1, imported: 1, rows: 1, problems: [] });
    assert.deepEqual(d.log.fetched, ['tok-csv']);
});

test('a file that will never import is reported and skipped; the other files still go in', async () => {
    const d = deps();
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox(), deps: d },
        grains(att('m1', 'fake.xlsx', 'tok-fake'), att('m2', 'colours.csv', 'tok-nomatch'), att('m3', 'prices.csv', 'tok-csv')));
    assert.equal(summary.imported, 1);
    assert.deepEqual(summary.problems.map((p) => [p.file, p.code]), [
        ['fake.xlsx', 'not_what_it_claims'],
        ['colours.csv', 'no_matching_columns'],
    ]);
    assert.deepEqual(d.log.writes.map((w) => w.rows.length), [1], 'nothing of a refused file is written');
});

test('every file of the run is recorded in the import log, imported or skipped with its reason', async () => {
    const d = deps();
    await runFileImport({ app, model: MODEL, connector: mailbox(), deps: d },
        grains(att('m1', 'fake.xlsx', 'tok-fake'), att('m2', 'prices.csv', 'tok-csv')));
    assert.equal(d.log.logged.length, 1);
    const { appId, connectorId, entries } = d.log.logged[0];
    assert.deepEqual([appId, connectorId], [app.id, 'conn_aa11bb']);
    assert.deepEqual(entries.map((e) => [e.file, e.outcome, e.rows, e.code ?? null]), [
        ['prices.csv', 'imported', 1, null],
        ['fake.xlsx', 'skipped', 0, 'not_what_it_claims'],
    ]);
});

test('a log that cannot be written never fails the import', async () => {
    const d = deps();
    d.recordFileImports = async () => { throw new Error('db away: secret-file-name.xlsx'); };
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox(), deps: d }, grains(att('m1', 'prices.csv', 'tok-csv')));
    assert.equal(summary.imported, 1);
});

test('a file over the size cap is refused before it is downloaded', async () => {
    const d = deps({ env: { STUDIO_MAIL_IMPORT_MAX_FILE_BYTES: '50' } });
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox(), deps: d }, grains(att('m1', 'Orders.xlsx', 'tok-xlsx', 5000)));
    assert.deepEqual(summary.problems.map((p) => p.code), ['too_large']);
    assert.deepEqual(d.log.fetched, []);
});

test('a file with more rows than the cap imports nothing of it', async () => {
    const d = deps({ env: { STUDIO_MAIL_IMPORT_MAX_ROWS: '1' } });
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox(), deps: d }, grains(att('m1', 'Orders.xlsx', 'tok-xlsx')));
    assert.deepEqual(summary.problems.map((p) => p.code), ['too_many_rows']);
    assert.match(summary.problems[0].message, /has 2 rows and the import takes at most 1\b/, 'the sentence names both numbers');
    const [entry] = d.log.logged[0].entries;
    assert.deepEqual([entry.limit, entry.counts], [1, { total: 2 }], 'the log keeps the numbers, so it can say them in any language');
    assert.equal(d.log.writes.length, 0);
});

test('files past the per-sync cap are reported, not silently dropped', async () => {
    const d = deps({ env: { STUDIO_MAIL_IMPORT_MAX_FILES: '1' } });
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox(), deps: d },
        grains(att('m1', 'prices.csv', 'tok-csv'), att('m2', 'Orders.xlsx', 'tok-xlsx')));
    assert.equal(summary.imported, 1);
    assert.deepEqual(summary.problems.map((p) => [p.file, p.code]), [['Orders.xlsx', 'over_file_cap']]);
});

test('a passing provider failure ends the sync to try again; after repeated failures the file is reported', async () => {
    const busy = Object.assign(new Error('throttled'), { status: 429 });
    const connector = mailbox();
    await assert.rejects(
        runFileImport({ app, model: MODEL, connector, deps: deps({ failing: { 'tok-csv': busy } }) }, grains(att('m1', 'prices.csv', 'tok-csv'))),
        /throttled/,
    );
    const summary = await runFileImport({ app, model: MODEL, connector, claim: { consecutiveErrors: GIVE_UP_AFTER - 1 }, deps: deps({ failing: { 'tok-csv': busy } }) },
        grains(att('m1', 'prices.csv', 'tok-csv')));
    assert.deepEqual(summary.problems.map((p) => p.code), ['provider_failed']);
});

test('a file that went in before a later file failed is logged as imported, and the next sync does not import it again', async () => {
    const failing = { 'tok-xlsx': Object.assign(new Error('throttled'), { status: 429 }) };
    const d = deps({ failing });
    const connector = mailbox();
    const files = grains(att('m1', 'prices.csv', 'tok-csv'), att('m2', 'Orders.xlsx', 'tok-xlsx'));
    await assert.rejects(runFileImport({ app, model: MODEL, connector, deps: d }, files), /throttled/);
    assert.deepEqual(d.log.logged.flatMap((l) => l.entries).map((e) => [e.file, e.outcome]), [['prices.csv', 'imported']],
        'the file that went in is logged, although the sync ends');
    // The sync failed, so no message was stored; the next one lists the same mail.
    delete failing['tok-xlsx'];
    d.log.fetched = [];
    const summary = await runFileImport({ app, model: MODEL, connector, deps: d }, files);
    assert.deepEqual(summary, { files: 1, imported: 1, rows: 2, problems: [] });
    assert.deepEqual(d.log.fetched, ['tok-xlsx']);
    assert.equal(d.log.writes.filter((w) => w.rows.some((r) => r.source === 'prices.csv')).length, 1, 'its rows are written once');
});

test('a sync that fails after its files went in imports none of them again on the next run', async () => {
    const d = deps();
    const connector = mailbox();
    const files = grains(att('m1', 'prices.csv', 'tok-csv'), att('m2', 'Orders.xlsx', 'tok-xlsx'));
    assert.equal((await runFileImport({ app, model: MODEL, connector, deps: d }, files)).imported, 2);
    // Writing the messages failed afterwards: they are still not stored.
    const again = await runFileImport({ app, model: MODEL, connector, deps: d }, files);
    assert.deepEqual(again, { files: 0, imported: 0, rows: 0, problems: [] });
    assert.equal(d.log.writes.length, 2);
});

test('a log that cannot be read leaves the import as it was: the stored messages decide', async () => {
    const d = deps();
    d.importedKeys = async () => { throw new Error('db away'); };
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox(), deps: d }, grains(att('m1', 'prices.csv', 'tok-csv')));
    assert.equal(summary.imported, 1);
});

test('the attachment the provider no longer has, and a refused table write, are the file\'s problems', async () => {
    const gone = Object.assign(new Error('gone'), { status: 404 });
    const d = deps({ failing: { 'tok-xlsx': gone } });
    d.writeRecordBatch = async () => { throw Object.assign(new Error('Storage quota exceeded'), { status: 409, code: 'quota_exceeded' }); };
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox(), deps: d },
        grains(att('m1', 'Orders.xlsx', 'tok-xlsx'), att('m2', 'prices.csv', 'tok-csv')));
    assert.deepEqual(summary.problems.map((p) => p.code), ['attachment_gone', 'write_refused']);
});

test('the malware scan stops a file', async () => {
    FILES['tok-eicar'] = Buffer.from('Article;Quantity\nEICAR;1\n');
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox(), deps: deps() }, grains(att('m1', 'bad.csv', 'tok-eicar')));
    assert.deepEqual(summary.problems.map((p) => p.code), ['malware']);
});

test('a sheet is picked by name or by position, and the header row may sit lower', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Cover']]), 'Cover');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Order 7'], ['Article', 'Quantity'], ['E-500', 9]]), 'Lines');
    FILES['tok-two'] = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    for (const sheet of ['Lines', 2]) {
        const d = deps();
        const summary = await runFileImport({ app, model: MODEL, connector: mailbox({ sheet, headerRow: 2, fileNameField: undefined }), deps: d }, grains(att('m1', 'o.xlsx', 'tok-two')));
        assert.deepEqual(summary.problems, []);
        assert.deepEqual(d.log.writes[0].rows, [{ article: 'E-500', quantity: 9 }]);
    }
    const missing = await runFileImport({ app, model: MODEL, connector: mailbox({ sheet: 'Nope' }), deps: deps() }, grains(att('m1', 'o.xlsx', 'tok-two')));
    assert.deepEqual(missing.problems.map((p) => p.code), ['sheet_missing']);
});

test('without a header row set, the import finds the column names below a title line, as the file sample does', async () => {
    FILES['tok-title'] = xlsx([['Orders week 12'], [], ['Article', 'Quantity'], ['F-600', 4], ['G-700', 8]]);
    const d = deps();
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox({ fileNameField: undefined }), deps: d }, grains(att('m1', 'week.xlsx', 'tok-title')));
    assert.deepEqual(summary.problems, []);
    assert.deepEqual(d.log.writes.flatMap((w) => w.rows), [{ article: 'F-600', quantity: 4 }, { article: 'G-700', quantity: 8 }]);
    const plain = deps();
    await runFileImport({ app, model: MODEL, connector: mailbox({ fileNameField: undefined }), deps: plain }, grains(att('m1', 'Orders.xlsx', 'tok-xlsx')));
    assert.deepEqual(plain.log.writes[0].rows, [{ article: 'A-100', quantity: 12 }, { article: 'B-200', quantity: 3 }], 'a header on the first row stays the header');
});

test('no file import, or nothing new: nothing is asked of the mailbox', async () => {
    const d = deps();
    assert.equal(await runFileImport({ app, model: MODEL, connector: { ...mailbox(), fileImport: undefined }, deps: d }, grains(att('m1', 'prices.csv', 'tok-csv'))), null);
    assert.deepEqual(await runFileImport({ app, model: MODEL, connector: mailbox(), deps: d }, grains()), { files: 0, imported: 0, rows: 0, problems: [] });
    assert.equal(d.log.identities, 0);
});

test('the caps are env tunables: generous defaults, any raised value is taken as is, 0 means no cap of its own', () => {
    const MB = 1024 * 1024;
    const pick = (c) => ({ maxFiles: c.maxFiles, maxBytes: c.maxBytes, maxRows: c.maxRows });
    assert.deepEqual(pick(importCaps({})), { maxFiles: 25, maxBytes: 100 * MB, maxRows: 0 });
    assert.deepEqual(pick(importCaps({ STUDIO_MAIL_IMPORT_MAX_FILE_BYTES: String(400 * MB), STUDIO_MAIL_IMPORT_MAX_ROWS: '2000000' })),
        { maxFiles: 25, maxBytes: 400 * MB, maxRows: 2_000_000 }, 'past the spreadsheet mirror\'s 20 MB and 10,000 rows');
    assert.deepEqual(pick(importCaps({ STUDIO_MAIL_IMPORT_MAX_FILES: '0', STUDIO_MAIL_IMPORT_MAX_FILE_BYTES: '0', STUDIO_MAIL_IMPORT_MAX_ROWS: '0' })),
        { maxFiles: 0, maxBytes: 0, maxRows: 0 });
    assert.ok(importCaps({}).maxInflated >= 100 * MB * 10, 'an .xlsx may inflate well past its own size');
});

test('the preview reads the mailbox and shows the rows, the mapping and the ignored columns, and writes nothing', async () => {
    const d = deps({ stored: ['m0'] });
    let ran = null;
    d.runConnector = async (connector, ctx) => {
        ran = { connector, ctx };
        return { grains: grains(att('m0', 'old.csv', 'tok-csv'), att('m1', 'Orders.xlsx', 'tok-xlsx'), att('m2', 'fake.xlsx', 'tok-fake')), meta: { mailbox: 'orders@example.test' } };
    };
    const preview = await previewFileImport(app, MODEL, mailbox(), d);
    assert.equal(ran.ctx.viewerId, app.userId);
    assert.deepEqual(ran.ctx.systemArgs, {}, 'no watermark: the whole look-back window');
    assert.equal(d.log.writes.length, 0);
    assert.deepEqual({ ...preview, files: undefined }, {
        mailbox: 'orders@example.test', table: ORDERS.id, filesFound: 3, alreadyImported: 1, wouldImport: 2, files: undefined, notShown: 0,
        handled: { file: 'old.csv' },
    });
    assert.deepEqual(preview.files[0], {
        file: 'Orders.xlsx', sheet: 'Sheet1', totalRows: 2,
        rows: [{ source: 'Orders.xlsx', article: 'A-100', quantity: 12 }, { source: 'Orders.xlsx', article: 'B-200', quantity: 3 }],
        mapping: [{ field: 'article', column: 'Article' }, { field: 'quantity', column: 'Quantity' }],
        ignoredColumns: ['Remarks'], missingColumns: [], unreadableCells: 0,
    });
    assert.deepEqual(preview.files[1].problem.code, 'not_what_it_claims');
});

test('with a row filter the preview reads on through the file and shows the first rows it keeps, with how many passed', async () => {
    FILES['tok-many'] = xlsx([['Article', 'Quantity'], ...Array.from({ length: 40 }, (_, i) => [`A-${i + 1}`, i + 1])]);
    const filtered = mailbox({ rowFilter: 'row.Quantity > 25' });
    const run = (env) => {
        const d = deps({ env });
        d.runConnector = async () => ({ grains: grains(att('m1', 'Many.xlsx', 'tok-many')), meta: {} });
        return previewFileImport(app, MODEL, filtered, d);
    };
    const [file] = (await run({})).files;
    assert.deepEqual(file.rows.map((r) => r.quantity), [26, 27, 28, 29, 30, 31, 32, 33, 34, 35], 'the first ten kept rows, from past the first ten of the file');
    assert.deepEqual([file.filtered, file.filterErrors, 'leftOut' in file], [{ read: 40, kept: 15 }, 0, false]);
    const [short] = (await run({ STUDIO_MAIL_IMPORT_FILTER_SCAN: '20' })).files;
    assert.deepEqual([short.rows, short.filtered], [[], { read: 20, kept: 0 }], 'the scan is an env tunable');
});

test('the preview refuses a connector without an import or with a missing table', async () => {
    await assert.rejects(previewFileImport(app, MODEL, { ...mailbox(), fileImport: undefined }, deps()), (e) => e.code === 'no_file_import');
    await assert.rejects(previewFileImport(app, MODEL, mailbox({ tableId: 'tbl_gone00' }), deps()), (e) => e.code === 'table_missing');
});

test('import again: the skipped file is fetched again from where it was and imported with the current limits', async () => {
    const { importAgain } = require('./mailboxFileImportAgain.mts');
    const d = deps({ stored: ['m1'], env: { STUDIO_MAIL_IMPORT_MAX_ROWS: '0' } });
    const claims = [];
    const entry = (entryId) => (entryId === '41' ? { file: 'Orders.xlsx', ref: { messageId: 'm1', attachmentId: 'tok-xlsx', threadKey: null, size: 100, format: 'xlsx' } } : null);
    d.retryable = async (_a, _c, entryId) => entry(entryId);
    d.claimRetry = async (appId, connectorId, entryId) => {
        claims.push([appId, connectorId, entryId]);
        return entry(entryId);
    };
    const result = await importAgain(app, MODEL, mailbox(), '41', d);
    assert.equal(result.rows, 2);
    assert.deepEqual(claims, [[app.id, 'conn_aa11bb', '41']]);
    assert.deepEqual(d.log.fetched, ['tok-xlsx'], 'the message is in the table already; the file is fetched anyway');
    assert.deepEqual(d.log.logged.at(-1).entries.map((e) => [e.file, e.outcome, e.rows, e.ref.attachmentId]), [['Orders.xlsx', 'imported', 2, 'tok-xlsx']]);
    await assert.rejects(importAgain(app, MODEL, mailbox(), '42', d), (e) => e.status === 409 && e.code === 'not_retryable');
});

test('import again leaves a file whose mail is not stored yet to the next sync, which imports it by itself', async () => {
    const { importAgain } = require('./mailboxFileImportAgain.mts');
    const d = deps({ stored: [] });
    const ref = { messageId: 'm1', attachmentId: 'tok-xlsx', threadKey: null, size: 100, format: 'xlsx' };
    let claimed = 0;
    d.retryable = async () => ({ file: 'Orders.xlsx', ref });
    d.claimRetry = async () => { claimed += 1; return { file: 'Orders.xlsx', ref }; };
    await assert.rejects(importAgain(app, MODEL, mailbox(), '41', d), (e) => e.status === 409 && e.code === 'sync_retries');
    assert.equal(claimed, 0, 'the entry is not spent: it can still be imported again later');
    assert.deepEqual(d.log.fetched, []);
    assert.equal(d.log.writes.length, 0);
});

test('the preview counts what a keyed import would do before anything is written', async () => {
    const d = deps();
    d.upsertRows = async (_a, _m, _t, rows, opts) => {
        assert.equal(opts.dryRun, true);
        return { inserted: [], wouldInsert: rows.length - 1, updated: 1, unchanged: 0, matchedIds: ['rec_x'], emptyKeys: 0, folded: 0 };
    };
    d.runConnector = async () => ({ grains: grains(att('m1', 'Orders.xlsx', 'tok-xlsx')), meta: {} });
    const preview = await previewFileImport(app, MODEL, mailbox({ matchOn: ['article'] }), d);
    assert.deepEqual(preview.files[0].counts, { total: 2, inserted: 1, updated: 1, unchanged: 0, removed: 0, folded: 0, emptyKeys: 0, deriveErrors: 0 });
    assert.equal(d.log.writes.length, 0);
});

test('inside a claimed sync every file keeps the claim fresh with its own token; without a claim nothing is touched', async () => {
    const touched = [];
    const d = deps();
    d.touchSync = async (...a) => { touched.push(a); return true; };
    const files = grains(att('m1', 'Orders.xlsx', 'tok-xlsx'), att('m2', 'prices.csv', 'tok-csv'));
    await runFileImport({ app, model: MODEL, connector: mailbox(), claim: { claimToken: 'claim-1' }, deps: d }, files);
    assert.deepEqual(touched, [[app.id, 'conn_aa11bb', 'claim-1'], [app.id, 'conn_aa11bb', 'claim-1']], 'one beat as each file starts');
    touched.length = 0;
    await runFileImport({ app, model: MODEL, connector: mailbox(), claim: null, deps: deps() }, files);
    await runFileImport({ app, model: MODEL, connector: mailbox(), claim: { watermark: null }, deps: { ...deps(), touchSync: d.touchSync } }, files);
    assert.deepEqual(touched, [], 'Import again and a forced run hold no claim to keep');
});

test('a claim that cannot be refreshed never fails the import', async () => {
    const d = deps();
    d.touchSync = async () => { throw new Error('database away'); };
    const summary = await runFileImport({ app, model: MODEL, connector: mailbox(), claim: { claimToken: 'claim-1' }, deps: d }, grains(att('m2', 'prices.csv', 'tok-csv')));
    assert.deepEqual([summary.imported, summary.rows], [1, 1]);
});

test('an import that stops part-way and cannot take its rows back says so on its entry, with how far it got', async () => {
    FILES['tok-big'] = Buffer.from(['Article;Quantity', ...Array.from({ length: 1500 }, (_, i) => `A-${i};${i}`)].join('\n'));
    const d = deps();
    const finished = [];
    let calls = 0;
    d.writeRecordBatch = async (_a, _m, _t, rows) => { calls += 1; if (calls === 2) throw Object.assign(new Error('connection lost'), { status: 503 }); return rows.map((_, i) => `rec_${i}`); };
    d.deleteRows = async () => { throw new Error('connection lost'); };
    d.importLog = {
        start: async () => '77', progress: async () => {}, addRows: async () => {}, rowIds: async () => [], dropRows: async () => {},
        earlierAttemptRows: async () => [], settleAttempts: async () => {},
    };
    d.finishFileImport = async (id, entry) => { finished.push([id, entry]); };
    await assert.rejects(runFileImport({ app, model: MODEL, connector: mailbox(), deps: d }, grains(att('m1', 'big.csv', 'tok-big'))), /connection lost/);
    assert.equal(finished.length, 1);
    const [id, entry] = finished[0];
    assert.deepEqual([id, entry.outcome, entry.code, entry.rows, entry.counts], ['77', 'skipped', 'import_partial', 1000, { total: 1500 }]);
    assert.match(entry.message, /stopped after 1,000 of 1,500 rows/);
});
