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

function deps({ provider = 'outlook', preview, importLog } = {}) {
    const log = { persisted: [], previews: [] };
    return {
        log,
        getApp: async (id) => (id === app.id ? app : null),
        canWrite: () => true,
        providerOfOwner: async (userId) => { assert.equal(userId, OWNER); return provider; },
        preview: preview || (async (a, model, connector) => { log.previews.push({ a, model, connector }); return { wouldImport: 1, files: [{ file: 'o.xlsx', rows: [{ article: 'A' }] }] }; }),
        importLog: importLog || (async () => []),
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
