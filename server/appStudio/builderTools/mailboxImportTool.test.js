'use strict';

/**
 * app_set_mailbox_import / app_preview_mailbox_import: the owner sets up a mailbox that
 * imports attached spreadsheets, from the builder or over MCP. The store, the owner's
 * accounts and the preview are the injected seams; the model gate is the real one.
 *
 * Run: cd server && node --test appStudio/builderTools/mailboxImportTool.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { applySetMailboxImport, applyPreviewMailboxImport } = require('./mailboxImportTool.mts');

const OWNER = 'owner-1';
const app = { id: 'app-1', userId: OWNER, organizationId: 'org-1' };
const ORDERS = { id: 'tbl_ordr01', key: 'orders', name: 'Orders', fields: [
    { id: 'fld_a', key: 'article', name: 'Article', type: 'text' },
    { id: 'fld_q', key: 'quantity', name: 'Quantity', type: 'number' },
] };
const MESSAGES = { id: 'tbl_msgs01', key: 'messages', name: 'Messages', fields: [
    { id: 'fld_m', key: 'provider_message_id', name: 'Message id', type: 'text', unique: true },
    { id: 'fld_r', key: 'received_at', name: 'Received', type: 'datetime' },
] };
const EXISTING = {
    id: 'conn_aa11bb', kind: 'mailbox', name: 'Inbox', provider: 'gmail', integrationId: 'gmail', mode: 'personal', folder: 'inbox',
    sync: { tableId: MESSAGES.id, mode: 'upsert', keyField: 'provider_message_id', retentionDays: 30 },
};

function draft(userId = OWNER, connectors = []) {
    return { appId: app.id, userId, dataModel: { modelVersion: 1, tables: [ORDERS, MESSAGES], roles: [], connectors }, dataModelVersion: 3 };
}

const { detectColumns, proposeTable } = require('../columnTypeDetect.mts');

/** A file sample the way appStudio/mailboxSamples.mts answers it. */
function sampleOf(header, rows, name = 'Weekly orders') {
    const columns = detectColumns(header, rows);
    return {
        filesFound: 1, file: { name: 'weekly_orders.xlsx', format: 'xlsx', size: 900 }, message: { subject: 'Orders week 12', from: 'Ann', receivedAt: '2026-12-01T09:00:00Z' },
        sheets: ['Orders'], sheet: 'Orders', headerRow: 1, header, rows, columns, proposal: proposeTable(name, columns),
    };
}
const SAMPLE = sampleOf(['Order nr', 'Datum', 'Bedrag', 'Status'], [
    ['A-1', '15-01-2026', '€ 12,50', 'open'], ['A-2', '16-01-2026', '€ 1.234,00', 'open'], ['A-3', '17-01-2026', '€ 3', 'paid'],
    ['A-4', '18-01-2026', '€ 4', 'open'], ['A-5', '19-01-2026', '€ 5', 'paid'], ['A-6', '20-01-2026', '€ 6', 'open'],
]);

function deps({ provider = 'outlook', preview, importLog, fileSample } = {}) {
    const log = { persisted: [], previews: [], samples: [] };
    return {
        log,
        getApp: async (id) => (id === app.id ? app : null),
        canWrite: () => true,
        providerOfOwner: async (userId) => { assert.equal(userId, OWNER); return provider; },
        preview: preview || (async (a, model, connector) => { log.previews.push({ a, model, connector }); return { wouldImport: 1, files: [{ file: 'o.xlsx', rows: [{ article: 'A' }] }] }; }),
        importLog: importLog || (async () => []),
        fileSample: fileSample || (async (a, connector, settings) => { log.samples.push({ a, connector, settings }); return SAMPLE; }),
        persist: async (draftWrap, next, rebase) => { log.persisted.push({ next, rebase }); draftWrap.dataModelVersion = 4; return { ok: true }; },
    };
}

test('only the owner may set up a mailbox import: it reads the owner\'s mail', async () => {
    const d = deps();
    const res = await applySetMailboxImport(draft('editor-2'), { tableId: ORDERS.id }, d);
    assert.match(res.error, /only the owner/);
    assert.equal(d.log.persisted.length, 0);
    const preview = await applyPreviewMailboxImport(draft('editor-2'), { tableId: ORDERS.id }, d);
    assert.match(preview.error, /only the owner/);
    assert.equal(d.log.previews.length, 0);
});

test('a new connector reads the owner\'s one account, gets its own mail table, keeps no bodies, and imports into the table', async () => {
    const d = deps();
    const res = await applySetMailboxImport(draft(), {
        tableId: ORDERS.id, mailbox: { mode: 'shared', address: 'Orders@Example.test', folder: 'Orders' },
        fileTypes: ['xlsx', 'csv'], columns: { quantity: 'Aantal' },
    }, d);
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.created, true);
    const { next } = d.log.persisted[0];
    const connector = next.connectors.find((c) => c.id === res.connectorId);
    const mailTable = next.tables.find((t) => t.id === res.messagesTableId);
    assert.equal(mailTable.key, 'mail_messages');
    assert.ok(mailTable.fields.some((f) => f.key === 'provider_message_id' && f.unique));
    assert.deepEqual({
        provider: connector.provider, mode: connector.mode, address: connector.address, folder: connector.folder,
        includeBody: connector.includeBody, retention: connector.sync.retentionDays, key: connector.sync.keyField,
    }, { provider: 'outlook', mode: 'shared', address: 'orders@example.test', folder: 'Orders', includeBody: false, retention: 30, key: 'provider_message_id' });
    assert.deepEqual(connector.fileImport, { tableId: ORDERS.id, fileTypes: ['xlsx', 'csv'], columns: { quantity: 'Aantal' } });
    assert.equal(res.modelVersion, 4);
});

test('an owner with both accounts, or none, is asked which one', async () => {
    const res = await applySetMailboxImport(draft(), { tableId: ORDERS.id }, deps({ provider: null }));
    assert.match(res.error, /mailbox\.provider/);
    const named = await applySetMailboxImport(draft(), { tableId: ORDERS.id, mailbox: { provider: 'gmail' } }, deps({ provider: null }));
    assert.equal(named.ok, true);
});

test('an existing mailbox gets the import, a new folder, and can switch it off again', async () => {
    const d = deps();
    const on = await applySetMailboxImport(draft(OWNER, [EXISTING]), { connectorId: EXISTING.id, tableId: ORDERS.id, mailbox: { folder: 'Orders' }, sheet: '2' }, d);
    assert.equal(on.created, false);
    const saved = d.log.persisted[0].next.connectors[0];
    assert.equal(saved.folder, 'Orders');
    assert.deepEqual(saved.fileImport, { tableId: ORDERS.id, sheet: 2 });
    assert.equal(d.log.persisted[0].next.tables.length, 2, 'no second mail table');

    const off = await applySetMailboxImport(draft(OWNER, [{ ...EXISTING, fileImport: { tableId: ORDERS.id } }]), { connectorId: EXISTING.id, off: true }, d);
    assert.equal(off.fileImport, null);
    assert.equal(d.log.persisted[1].next.connectors[0].fileImport, undefined);
});

test('the model gate refuses a wrong setting before anything is saved or read', async () => {
    const d = deps();
    const own = await applySetMailboxImport(draft(OWNER, [EXISTING]), { connectorId: EXISTING.id, tableId: MESSAGES.id }, d);
    assert.match(own.error, /a table of its own/);
    const unknown = await applySetMailboxImport(draft(OWNER, [EXISTING]), { connectorId: 'conn_nope00', tableId: ORDERS.id }, d);
    assert.match(unknown.error, /Unknown mailbox connector/);
    assert.match(unknown._fixHint, /conn_aa11bb/);
    const shared = await applyPreviewMailboxImport(draft(), { tableId: ORDERS.id, mailbox: { mode: 'shared' } }, d);
    assert.match(shared.error, /address/);
    assert.equal(d.log.persisted.length + d.log.previews.length, 0);
});

test('the preview reads with the unsaved connector and its would-be mail table, and saves nothing', async () => {
    const d = deps();
    const res = await applyPreviewMailboxImport(draft(), { tableId: ORDERS.id, nameContains: 'order' }, d);
    assert.equal(res.ok, true);
    assert.equal(res.dryRun, true);
    assert.equal(res.wouldImport, 1);
    assert.equal(d.log.persisted.length, 0);
    const { a, model, connector } = d.log.previews[0];
    assert.equal(a, app);
    assert.ok(model.tables.some((t) => t.id === connector.sync.tableId), 'the mail table it would create is part of the model it reads with');
    assert.deepEqual(connector.fileImport, { tableId: ORDERS.id, nameContains: 'order' });
});

test('a preview that cannot reach the mailbox says what the owner must do', async () => {
    const d = deps({ preview: async () => { throw Object.assign(new Error('Connect outlook in Settings → Connections to use this mailbox.'), { code: 'connection_required' }); } });
    const res = await applyPreviewMailboxImport(draft(), { tableId: ORDERS.id }, d);
    assert.match(res.error, /could not read the mailbox/);
    assert.equal(res.code, 'connection_required');
    assert.match(res._fixHint, /Settings → Connections/);
});

test('the preview carries the newest import log entries of the connector, and survives an unreadable log', async () => {
    const asked = [];
    const entries = [{ file: 'o.xlsx', outcome: 'skipped', rows: 0, code: 'header_missing', message: 'No header row.', at: '2026-12-01T10:00:00.000Z' }];
    const withLog = await applyPreviewMailboxImport(draft(OWNER, [EXISTING]), { connectorId: EXISTING.id, tableId: ORDERS.id },
        deps({ importLog: async (appId, connectorId, limit) => { asked.push([appId, connectorId, limit]); return entries; } }));
    assert.deepEqual(withLog.recentImports, entries);
    assert.deepEqual(asked, [[app.id, EXISTING.id, 20]]);
    const broken = await applyPreviewMailboxImport(draft(OWNER, [EXISTING]), { connectorId: EXISTING.id, tableId: ORDERS.id },
        deps({ importLog: async () => { throw new Error('db away'); } }));
    assert.equal(broken.ok, true);
    assert.equal('recentImports' in broken, false);
});

// ── A table from the newest file ────────────────────────────────────────────

test('without a tableId the preview shows the newest file and the table it proposes, with detected types', async () => {
    const d = deps();
    const res = await applyPreviewMailboxImport(draft(), { mailbox: { mode: 'shared', address: 'team@example.test', folder: 'Inbox/Orders' }, nameContains: 'orders' }, d);
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.file.name, 'weekly_orders.xlsx');
    assert.deepEqual(res.columns.map((c) => [c.column, c.kind]), [['Order nr', 'text'], ['Datum', 'date'], ['Bedrag', 'amount'], ['Status', 'text']]);
    assert.deepEqual(res.columns[3].choiceOptions, ['open', 'paid']);
    assert.deepEqual(res.proposedTable.fields.map((f) => f.type), ['text', 'date', 'number', 'text']);
    assert.match(res.note, /createTable: true/);
    const { connector, settings } = d.log.samples[0];
    assert.equal(connector.fileImport, undefined, 'no import is planned without a table');
    assert.equal(connector.folder, 'Inbox/Orders');
    assert.deepEqual(settings, { nameContains: 'orders' });
    assert.equal(d.log.persisted.length, 0);
});

test('with a tableId the preview also carries the file sample and how it fits that table', async () => {
    const d = deps();
    const res = await applyPreviewMailboxImport(draft(), { tableId: ORDERS.id }, d);
    assert.equal(res.wouldImport, 1);
    assert.equal(res.fileSample.proposedTable.name, 'Weekly orders');
    assert.deepEqual(d.log.samples[0].settings.fields.map((f) => f.key), ['article', 'quantity'], 'the target table\'s fields, for the fit');
});

test('createTable makes the proposed table, with the overrides, and points the import at it in one save', async () => {
    const d = deps();
    const res = await applySetMailboxImport(draft(), {
        createTable: true, tableName: 'Orders in', columnKinds: { status: 'choice' }, columnNames: { 'Order nr': 'Order number' }, skipColumns: ['Datum'],
        mailbox: { folder: 'Beeflow' }, fileTypes: ['xlsx'],
    }, d);
    assert.equal(res.ok, true, JSON.stringify(res));
    const { next, rebase } = d.log.persisted[0];
    const table = next.tables.find((t) => t.id === res.createdTableId);
    assert.equal(table.name, 'Orders in');
    assert.equal(table.key, 'orders_in');
    assert.deepEqual(table.fields.map((f) => [f.key, f.name, f.type]), [['order_nr', 'Order number', 'text'], ['bedrag', 'Bedrag', 'number'], ['status', 'Status', 'select']]);
    assert.deepEqual(table.fields[1].display, { currency: 'EUR' });
    assert.deepEqual(table.fields[2].options, ['open', 'paid']);
    const connector = next.connectors.find((c) => c.id === res.connectorId);
    assert.deepEqual(connector.fileImport, { tableId: table.id, fileTypes: ['xlsx'], columns: { order_nr: 'Order nr', bedrag: 'Bedrag', status: 'Status' } });
    const rebased = rebase({ tables: [], connectors: [] });
    assert.ok(rebased.tables.some((t) => t.id === table.id), 'the new table survives a rebase onto the server model');
    assert.ok(rebased.tables.some((t) => t.id === res.messagesTableId));
});

test('createTable refuses a tableId next to it, an unknown kind, and a mailbox with no matching file', async () => {
    const both = await applySetMailboxImport(draft(), { createTable: true, tableId: ORDERS.id }, deps());
    assert.match(both.error, /not both/);
    const kind = await applySetMailboxImport(draft(), { createTable: true, columnKinds: { Datum: 'calendar' } }, deps());
    assert.match(kind.error, /not one of/);
    const d = deps({ fileSample: async () => ({ filesFound: 0, file: null }) });
    const none = await applySetMailboxImport(draft(), { createTable: true }, d);
    assert.match(none.error, /No attached file/);
    assert.equal(d.log.persisted.length, 0);
});
