'use strict';

/**
 * A mailbox file import after its table was emptied: the file goes in again. The import log is the
 * real store on a real Postgres (PGlite behind the real db.js), emptying runs emptyAppData.mts with
 * the real reset of the connectors (stores/studioAppData/connectorSync.js resetSyncStates), and
 * "Import now" (mailboxFileImportNow.mts) reads the real log. The mailbox and the table rows are
 * stand-ins.
 *
 * What it pins: import, then "Import now" again says the file is in already; empty the table, and
 * "Import now" writes the file's rows again. A model save that drops the table the import wrote
 * into forgets its log and ledger too (forgetImportsOfGoneTables).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/mailboxFileImportEmpty.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { usePglitePool } = require('../testUtils/pglitePool');

const { pg, close } = usePglitePool();

const app = { id: 'app-mfe', userId: 'owner-1', organizationId: 'org-1' };
const MESSAGES = { id: 'tbl_mfemsg1', key: 'messages', fields: [{ key: 'provider_message_id', type: 'text', unique: true }] };
const LINES = { id: 'tbl_mfelin1', key: 'lines', name: 'Lines', fields: [{ key: 'article', name: 'Article', type: 'text' }, { key: 'quantity', name: 'Quantity', type: 'number' }] };
const CONNECTOR = {
    id: 'conn_mfe001', kind: 'mailbox', provider: 'gmail',
    sync: { tableId: MESSAGES.id, mode: 'upsert', keyField: 'provider_message_id' },
    fileImport: { tableId: LINES.id, fileTypes: ['csv'] },
};
const MODEL = { tables: [MESSAGES, LINES], connectors: [CONNECTOR] };
const BYTES = Buffer.from('Article;Quantity\nART-1;5\nART-2;6\n');

let connectorSync;
let importNow;
let emptyAppData;

before(async () => {
    await require('../stores/studioAppStore').initDB();
    await require('../stores/studioAppDataStore').initDB();
    await pg.query(`INSERT INTO studio_apps (id, user_id, name) VALUES ($1, $2, 'Orders') ON CONFLICT DO NOTHING`, [app.id, app.userId]);
    connectorSync = require('../stores/studioAppData/connectorSync');
    ({ importNow } = require('./mailboxFileImportNow.mts'));
    ({ emptyAppData } = require('./emptyAppData.mts'));
}, { timeout: 120_000 });
after(close);

/** The mailbox (one stored message with one file) and the rows of the lines table. */
function world() {
    const lines = [];
    const deps = {
        runConnector: async () => ({ grains: [
            { rows: [{ provider_message_id: 'm-1', received_at: '2026-12-01T08:00:00Z' }] },
            { rows: [{ provider_message_id: 'm-1', filename: 'list.csv', size: BYTES.length, file: { messageId: 'm-1', attachmentId: 'tok-1' } }] },
        ] }),
        resolveMailboxIdentity: async () => ({ provider: 'gmail', tokens: {}, onRefresh: null, mailbox: {} }),
        getAttachmentBytes: async () => ({ buffer: BYTES }),
        scanBuffer: async () => ({ clean: true }),
        writeRecordBatch: async (_a, _m, _t, rows) => { lines.push(...rows); return rows.map((_, i) => `rec_${lines.length}_${i}`); },
        compileKeyIndex: (_t, _c, keys) => ({ sql: 'SELECT key lookup', params: keys }),
        // The look at whether the lines table holds a row; else the lookup of the stored message.
        query: async (_o, _a, sql, keys) => (sql.startsWith('SELECT 1 AS one FROM')
            ? { rows: lines.length ? [{ one: 1 }] : [] }
            : { rows: keys.filter((k) => k === 'm-1').map((k) => ({ id: `rec_${k}`, k })) }),
        tableRoom: async () => ({ rows: lines.length, cap: 0 }),
        ensureKeyIndex: async () => ({ created: null, dropped: [] }),
        deleteRows: async () => 0,
        importLog: null,
        env: {},
    };
    return { lines, deps };
}

/** Empty the lines table the way the route does, with the real reset of the connectors. */
function emptyLines(lines) {
    return emptyAppData(app, MODEL, [LINES.id], {
        batch: async (_o, _a, statements) => statements.map(() => { const n = lines.length; lines.length = 0; return { changes: n }; }),
        compileDeleteAll: (t) => ({ sql: `DELETE FROM "${t.key}"`, params: [] }),
        purgeAttachments: async () => {},
        setRowCount: async () => {},
        bumpDataVersion: async () => {},
        resetSyncStates: connectorSync.resetSyncStates,
    });
}

test('import, empty the table, import again: the rows are written again', async () => {
    const { lines, deps } = world();
    const first = await importNow(app, MODEL, CONNECTOR, deps);
    assert.equal(first.outcome, 'started');
    assert.equal((await first.done).rows, 2);
    assert.deepEqual(await importNow(app, MODEL, CONNECTOR, deps), { outcome: 'none', code: 'already_imported', file: 'list.csv' });

    const emptied = await emptyLines(lines);
    assert.deepEqual(emptied.emptied.map((e) => [e.key, e.rows]), [['lines', 2]]);
    const log = await pg.query('SELECT COUNT(*)::int AS n FROM studio_app_mail_file_imports WHERE app_id = $1', [app.id]);
    assert.equal(log.rows[0].n, 0, 'the import log of the connector writing into the table went with it');

    const again = await importNow(app, MODEL, CONNECTOR, deps);
    assert.equal(again.outcome, 'started');
    assert.equal((await again.done).rows, 2);
    assert.deepEqual(lines.map((r) => r.article), ['ART-1', 'ART-2']);
});

test('a model without the table the import wrote into forgets its log and ledger', async () => {
    const store = require('../stores/studioAppData/mailFileImports.mts').mailFileImportStore();
    await pg.exec('DELETE FROM studio_app_mail_file_imports; DELETE FROM studio_app_mail_import_rows');
    await store.record(app.id, 'conn_keep01', app.userId, [{ file: 'a.csv', outcome: 'imported', rows: 1 }]);
    await store.record(app.id, 'conn_gone01', app.userId, [{ file: 'b.csv', outcome: 'imported', rows: 1 }]);
    await store.addRows(app.id, 'conn_keep01', 'tbl_kept001', ['r1']);
    await store.addRows(app.id, 'conn_gone01', 'tbl_gone001', ['r2']);
    const forgotten = await connectorSync.forgetImportsOfGoneTables(app.id, {
        tableIds: ['tbl_kept001'],
        importers: [{ connectorId: 'conn_keep01', tableId: 'tbl_kept001' }, { connectorId: 'conn_gone01', tableId: 'tbl_gone001' }],
    });
    assert.equal(forgotten, 1);
    const logs = await pg.query('SELECT connector_id FROM studio_app_mail_file_imports WHERE app_id = $1 ORDER BY connector_id', [app.id]);
    assert.deepEqual(logs.rows.map((r) => r.connector_id), ['conn_keep01']);
    const ledger = await pg.query('SELECT table_id FROM studio_app_mail_import_rows WHERE app_id = $1', [app.id]);
    assert.deepEqual(ledger.rows.map((r) => r.table_id), ['tbl_kept001']);
});
