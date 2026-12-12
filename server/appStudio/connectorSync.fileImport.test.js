'use strict';

/**
 * The mailbox file import as the sync drives it: it runs after the mail is listed and
 * BEFORE anything is written, its summary rides on the sync result, and a provider
 * failure inside it fails the run with nothing written (so the next run finds the same
 * mail new again). The import itself is in mailboxFileImportRun.test.js.
 *
 * Run: cd server && node --test appStudio/connectorSync.fileImport.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { withSyncFakes } = require('../testUtils/syncUpsertFake');
const connectorSync = require('./connectorSync');

const app = { id: 'app-1', userId: 'owner-1', organizationId: 'org-1' };
const MESSAGES = { id: 'tbl_msgs01', key: 'messages', fields: [
    { key: 'provider_message_id', type: 'text', unique: true, sourcePath: 'provider_message_id' },
] };
const ORDERS = { id: 'tbl_ordr01', key: 'orders', fields: [{ key: 'article', name: 'Article', type: 'text' }] };
const MODEL = { tables: [MESSAGES, ORDERS] };
const connector = {
    id: 'conn_aa11bb', kind: 'mailbox', provider: 'outlook',
    sync: { tableId: MESSAGES.id, mode: 'upsert', keyField: 'provider_message_id', retentionDays: 30 },
    fileImport: { tableId: ORDERS.id },
};
const RUN = { rows: [], grains: [
    { level: 0, rows: [{ provider_message_id: 'm1' }] },
    { level: 1, rows: [{ provider_message_id: 'm1', filename: 'o.csv', size: 10, file: { messageId: 'm1', attachmentId: 'tok' } }] },
] };

function harness() {
    const log = { order: [], finish: null };
    const _deps = {
        runConnector: async () => RUN,
        claimSync: async () => ({ watermark: null, lastRunAt: '2026-11-01T10:00:00.000Z', consecutiveErrors: 0 }),
        finishSync: async (_a, _c, payload) => { log.finish = payload; },
        compileKeyIndex: (_t, _k, keys) => ({ sql: 'SELECT', params: keys }),
        query: async () => ({ rows: [] }),
        exec: async () => ({ changes: 0 }),
        writeRecordBatch: async (_a, _m, table, rows) => { log.order.push(`write:${table.key}`); return rows.map((_, i) => `rec_${i}`); },
        writeRecord: async () => ({ changes: 1 }),
        compileDeleteOlderThan: () => ({ sql: 'DELETE', params: [], where: '1=1', whereParams: [] }),
        setRowCount: async () => {},
        bumpDataVersion: async () => {},
        adoptRecordedReplies: async () => {},
        refreshThreadLabels: async () => 0,
    };
    withSyncFakes(_deps);
    return { log, _deps };
}

test('the import runs before the mail is written, and its summary is on the sync result', async () => {
    const h = harness();
    let seen = null;
    h._deps.runFileImport = async (ctx, grains) => {
        h.log.order.push('import');
        seen = { ctx, grains };
        return { files: 1, imported: 1, rows: 3, problems: [] };
    };
    const res = await connectorSync.syncConnector(app, MODEL, connector, { _deps: h._deps });
    assert.deepEqual(h.log.order, ['import', 'write:messages']);
    assert.equal(seen.ctx.connector.id, connector.id);
    assert.equal(seen.ctx.claim.consecutiveErrors, 0, 'the claim tells the import how many runs failed before');
    assert.equal(seen.grains, RUN.grains);
    assert.deepEqual(res.fileImport, { files: 1, imported: 1, rows: 3, problems: [] });
    assert.equal(h.log.finish.status, 'ok');
});

test('the import gets the claim\'s token and the store\'s heartbeat, so its beats keep the claim', async () => {
    const h = harness();
    const touched = [];
    h._deps.claimSync = async () => ({ watermark: null, lastRunAt: '2026-11-01T10:00:00.000Z', consecutiveErrors: 0, claimToken: 'claim-1' });
    h._deps.touchSync = async (...a) => { touched.push(a); return true; };
    h._deps.runFileImport = async (ctx) => {
        await ctx.deps.touchSync(ctx.app.id, ctx.connector.id, ctx.claim.claimToken);
        return { files: 0, imported: 0, rows: 0, problems: [] };
    };
    await connectorSync.syncConnector(app, MODEL, connector, { _deps: h._deps });
    assert.deepEqual(touched[0], [app.id, connector.id, 'claim-1'], 'the import beats first');
    assert.ok(touched.length > 1 && touched.every((t) => t[2] === 'claim-1'), 'the run beats the same claim before each write');
    assert.equal(typeof connectorSync._defaultDeps().touchSync, 'function', 'wired by default');
});

test('a provider failure inside the import fails the run with nothing written', async () => {
    const h = harness();
    h._deps.runFileImport = async () => { throw Object.assign(new Error('The mail provider is busy'), { status: 429 }); };
    await assert.rejects(connectorSync.syncConnector(app, MODEL, connector, { _deps: h._deps }), /busy/);
    assert.deepEqual(h.log.order, []);
    assert.equal(h.log.finish.status, 'error');
});

test('a connector without an import gets no fileImport on its result', async () => {
    const h = harness();
    const res = await connectorSync.syncConnector(app, MODEL, { ...connector, fileImport: undefined }, { _deps: h._deps });
    assert.equal(res.fileImport, undefined);
    assert.deepEqual(h.log.order, ['write:messages']);
});
