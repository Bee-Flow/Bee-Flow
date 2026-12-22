'use strict';

/**
 * The mailbox "new record" hook as the sync drives it: the rows a sync INSERTED (not the ones
 * it updated) go to mailboxNewRecordHook.mts, once the claim is released, and the hook's
 * failure never fails the sync. The runner itself is in mailboxNewRecordHook.test.js.
 *
 * Run: cd server && node --test appStudio/connectorSync.hook.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const connectorSync = require('./connectorSync');
const { withSyncFakes } = require('../testUtils/syncUpsertFake');

const app = { id: 'app-1', userId: 'owner-1', organizationId: 'org-1' };
const THREADS = { id: 'tbl_aaaaaa', key: 'threads', name: 'Threads', fields: [
    { id: 'fld_1', key: 'ext_id', name: 'id', type: 'text', unique: true, sourcePath: 'id' },
    { id: 'fld_2', key: 'subject', name: 'subject', type: 'text', sourcePath: 'subject' },
] };
const MESSAGES = { id: 'tbl_bbbbbb', key: 'messages', name: 'Messages', fields: [
    { id: 'fld_3', key: 'thread', name: 'Thread', type: 'relation', relation: { table: THREADS.id } },
    { id: 'fld_4', key: 'ext_id', name: 'id', type: 'text', unique: true, sourcePath: 'id' },
    { id: 'fld_5', key: 'direction', name: 'direction', type: 'text', sourcePath: 'direction' },
] };
const MODEL = { modelVersion: 1, tables: [THREADS, MESSAGES], roles: [], roleMapping: { default: 'app', byGroup: {} } };
const HOOK = { actionId: 'act_hook', target: 'inbound_message' };

function mailbox(extra = {}) {
    return {
        id: 'conn_ab12cd', kind: 'mailbox', name: 'Desk', groupIntoThreads: true,
        sync: { tableId: THREADS.id, mode: 'upsert', keyField: 'id',
            children: [{ tableId: MESSAGES.id, level: 1, parentLevel: 0, relationField: 'thread', mode: 'upsert', keyField: 'id' }] },
        ...extra,
    };
}

const RUN = { rows: [], grains: [
    { level: 0, rows: [{ id: 't1', subject: 'A' }, { id: 't2', subject: 'B' }] },
    { level: 1, parentLevel: 0, rows: [
        { id: 'm1', direction: 'inbound', _parentIndex: 0 },
        { id: 'm2', direction: 'outbound', _parentIndex: 1 },
    ] },
] };

/** A sync with the fake store: `existing` keys are updates, anything else an insert. */
function harness(run, existing = [], { firstRun = false } = {}) {
    const log = { finish: null, order: [] };
    let next = 0;
    const store = new Map(existing.map((k) => [k, `rec_old_${k}`]));
    const _deps = {
        runConnector: async () => run,
        // A connector that synced before: its first run only fills the lookback window.
        claimSync: async () => ({ watermark: null, lastRunAt: firstRun ? null : '2026-11-01T10:00:00.000Z' }),
        finishSync: async (_a, _c, payload) => { log.order.push('finish'); log.finish = payload; },
        compileKeyIndex: (_t, _k, keys) => ({ sql: 'SELECT', params: keys }),
        query: async (_o, _a, _s, keys) => ({ rows: (keys || []).filter((k) => store.has(String(k))).map((k) => ({ id: store.get(String(k)), k })) }),
        exec: async () => ({ changes: 0 }),
        writeRecordBatch: async (_a, _m, _t, rows) => rows.map(() => `rec_${next++}`),
        writeRecord: async (_a, _m, _t, _v, opts) => ({ id: opts.recordId, changes: 1 }),
        compileDeleteOlderThan: () => ({ sql: 'DELETE', params: [], where: '1=1', whereParams: [] }),
        setRowCount: async () => {},
        bumpDataVersion: async () => {},
        adoptRecordedReplies: async () => {},
    };
    withSyncFakes(_deps);
    return { log, _deps };
}

test('hook: the inserted conversations and messages are handed over, after finishSync', async () => {
    const h = harness(RUN, ['t2']);
    let seen;
    h._deps.runNewRecordHook = async (appArg, _model, conn, news) => { h.log.order.push('hook'); seen = { appArg, conn, news }; return { ran: 1, failed: 0, refused: 0, skippedLimit: 0 }; };

    const res = await connectorSync.syncConnector(app, MODEL, mailbox({ onNewRecord: HOOK }), { _deps: h._deps });

    assert.deepEqual(h.log.order, ['finish', 'hook']);
    assert.equal(seen.appArg, app);
    assert.deepEqual(seen.news.thread.map((r) => r.values.ext_id), ['t1'], 't2 existed: an update, not new');
    assert.deepEqual(seen.news.message.map((r) => [r.values.ext_id, r.values.direction]), [['m1', 'inbound'], ['m2', 'outbound']]);
    assert.ok(seen.news.message.every((r) => /^rec_/.test(r.id)));
    assert.deepEqual(res.hook, { ran: 1, failed: 0, refused: 0, skippedLimit: 0 });
});

test('a later expansion stores history without replaying hooks or importing old files', async () => {
    const startedAt = '2026-10-19T10:00:00.000Z';
    const past = '2026-10-15T10:00:00.000Z';
    const recent = '2026-10-19T10:04:00.000Z';
    const rows = [past, past, recent].map((received_at, i) => ({ id: 'm' + i, received_at, direction: 'inbound', _parentIndex: 0 }));
    const run = { meta: { searchCount: 1, nextThreadOffset: 50 }, grains: [
        { level: 0, rows: [{ id: 't1', subject: 'Initial' }] },
        { level: 1, rows },
        { level: 2, rows: rows.map((r, i) => ({ messageId: r.id, _parentIndex: i })) },
    ] };
    const h = harness(run, ['t1']);
    const progress = { offset: 25, startedAt };
    h._deps.claimSync = async () => ({ threadProgress: progress, lastRunAt: '2026-10-19T10:08:00.000Z', watermark: recent });
    h._deps.runConnector = async (_c, opts) => {
        assert.deepEqual(opts.systemArgs, { since: recent, threadOffset: 25 });
        return run;
    };
    let hooks, files;
    h._deps.runFileImport = async (_ctx, grains) => { files = grains[2].rows.map(r => r.messageId); };
    h._deps.runNewRecordHook = async (_a, _m, _c, news) => { hooks = news.message.map(r => r.values.ext_id); };
    const res = await connectorSync.syncConnector(app, MODEL, mailbox({ onNewRecord: HOOK }), { _deps: h._deps });
    assert.equal(res.inserted, 3, 'all messages were written');
    assert.deepEqual(hooks, ['m0', 'm2'], 'the direct hit and a reply since the initial sweep are new work');
    assert.deepEqual(files, ['m0', 'm2']);
    assert.equal(run.grains[2].rows.length, 3, 'the original attachment grain remains intact');
    assert.deepEqual(h.log.finish.threadProgress, { offset: 50, startedAt });
});

test('a first sweep saves its cutoff, while a replacement sync never rotates', async () => {
    const startedAt = '2026-10-19T10:00:00.000Z';
    const run = { ...RUN, meta: { searchCount: 2, nextThreadOffset: 25 } };
    const h = harness(run);
    h._deps.claimSync = async () => ({ lastRunAt: null, startedAt });
    const c = mailbox();
    await connectorSync.syncConnector(app, MODEL, c, { _deps: h._deps });
    assert.deepEqual(h.log.finish.threadProgress, { offset: 25, startedAt });
    const progress = h.log.finish.threadProgress;
    c.sync.children[0].mode = 'replace';
    h._deps.claimSync = async () => ({ lastRunAt: startedAt, threadProgress: progress });
    h._deps.compileDeleteAll = () => ({ sql: 'DELETE', params: [] });
    h._deps.runConnector = async (_c, opts) => {
        assert.equal(opts.systemArgs.threadOffset, undefined);
        return run;
    };
    await connectorSync.syncConnector(app, MODEL, c, { _deps: h._deps });
    assert.equal(h.log.finish.threadProgress, undefined);
});

test('an older partial header cannot replace the last expanded subject or date', async () => {
    const { keepNewerHeaders } = require('./mailboxThreadSync.mts');
    const table = { key: 'tickets', fields: [{ key: 'external', sourcePath: 'thread_key' }, { key: 'last_message_at' }] };
    const rows = ['a', 'b', 'c', 'd'].map(thread_key => ({ thread_key, last_message_at: '2026-03-01T10:00:00Z', subject: 'Found' }));
    rows[3].message_count = 1;
    const deps = { query: async (ownerId, appId, sql, params) => {
        assert.deepEqual([ownerId, appId], [app.userId, app.id]);
        assert.match(sql, /"external" AS k/);
        assert.deepEqual(params, ['a', 'b', 'c']);
        return { rows: [{ k: 'a', at_time: '2026-03-01T11:00:00Z' }, { k: 'b', at_time: '2026-03-01T08:00:00Z' }] };
    } };
    assert.deepEqual(await keepNewerHeaders({ app, table, deps }, rows), [{ thread_key: 'a' }, ...rows.slice(1)]);
});

test('hook: a flat mailbox hands over its messages; other kinds and an unset hook never ask', async () => {
    const flat = (extra = {}) => ({ id: 'conn_ab12cd', kind: 'mailbox', name: 'Flat', sync: { tableId: MESSAGES.id, mode: 'upsert', keyField: 'id' }, ...extra });
    const h = harness({ rows: [{ id: 'm1', direction: 'inbound' }] });
    const calls = [];
    h._deps.runNewRecordHook = async (_a, _m, _c, news) => { calls.push(news); return null; };

    await connectorSync.syncConnector(app, MODEL, flat({ onNewRecord: HOOK }), { _deps: h._deps });
    assert.deepEqual(calls[0].thread, []);
    assert.deepEqual(calls[0].message.map((r) => r.values.ext_id), ['m1']);

    calls.length = 0;
    await connectorSync.syncConnector(app, MODEL, flat(), { _deps: h._deps });
    await connectorSync.syncConnector(app, MODEL, flat({ kind: 'rest', onNewRecord: HOOK }), { _deps: h._deps });
    assert.equal(calls.length, 0);
});

test('hook: a hook that rejects does not fail the sync', async () => {
    const h = harness(RUN);
    h._deps.runNewRecordHook = async () => { throw new Error('hook down'); };
    const res = await connectorSync.syncConnector(app, MODEL, mailbox({ onNewRecord: HOOK }), { _deps: h._deps });
    assert.equal(res.inserted, 4);
    assert.equal(h.log.finish.status, 'ok');
});

test('hook: not on a connector\'s first run, which fills the lookback window with mail that was already there', async () => {
    const h = harness(RUN, [], { firstRun: true });
    let called = false;
    h._deps.runNewRecordHook = async () => { called = true; return null; };
    const res = await connectorSync.syncConnector(app, MODEL, mailbox({ onNewRecord: HOOK }), { _deps: h._deps });
    assert.equal(called, false);
    assert.equal(res.inserted, 4, 'the rows are still written');
    assert.equal(res.hook, undefined);
});

test('mailbox resumes a failed search page without moving the watermark or replaying inserts', async () => {
    const since = '2026-10-19T10:00:00.000Z';
    const until = '2026-10-19T11:00:00.000Z';
    const tied = '2026-10-19T10:41:00.000Z';
    const newest = '2026-10-19T10:55:00.000Z';
    const arrived = '2026-10-19T11:01:00.000Z';
    for (const total of [101, 250]) {
        const c = mailbox({ groupIntoThreads: false, onNewRecord: HOOK, sync: {
            tableId: MESSAGES.id, mode: 'upsert', keyField: 'id', incremental: { field: 'received_at' },
        } });
        const h = harness(null);
        let claim = { watermark: since, lastRunAt: since, claimToken: 'claim' };
        const written = new Map();
        const hooks = [];
        const offsets = [];
        let fail = true;
        h._deps.claimSync = async () => claim;
        h._deps.touchSync = async () => true;
        h._deps.finishSync = async (_a, _c, result) => {
            if (result.status === 'ok') claim = { ...claim, watermark: result.watermark, threadProgress: result.threadProgress };
            return true;
        };
        h._deps.query = async (_o, _a, _sql, keys) => ({
            rows: keys.filter(id => written.has(id)).map(k => ({ id: written.get(k), k })),
        });
        h._deps.writeRecordBatch = async (_a, _m, _t, rows) => rows.map(({ ext_id }) => {
            assert.ok(!written.has(ext_id));
            const id = 'record-' + ext_id;
            written.set(ext_id, id);
            return id;
        });
        h._deps.runNewRecordHook = async (_app, _model, _connector, news) => {
            hooks.push(...news.message.map(row => row.values.ext_id));
        };
        h._deps.runConnector = async (_c, { systemArgs }) => {
            assert.equal(systemArgs.mailboxPaging, true);
            const nextWindow = systemArgs.since === newest;
            const window = systemArgs.mailboxPage || {
                since: systemArgs.since, until: nextWindow ? '2026-10-19T12:00:00.000Z' : until, pageToken: null,
            };
            const offset = Number(window.pageToken || 0);
            offsets.push(offset);
            if (offset === 100 && fail) {
                fail = false;
                throw Error('provider is busy');
            }
            if (!nextWindow) assert.deepEqual([window.since, window.until], [since, until]);
            const rows = nextWindow ? [{ id: 'new', received_at: arrived }] : Array.from({
                length: Math.min(100, total - offset),
            }, (_, i) => ({ id: 'm' + (i + offset), received_at: i + offset === 0 ? newest : tied }));
            if (offset && !nextWindow) rows.push({ id: 'm0', received_at: newest });
            const nextMailboxPage = offset + 100 < total && !nextWindow
                ? { ...window, pageToken: String(offset + 100) } : null;
            return { rows, meta: { mailboxWindow: window, nextMailboxPage } };
        };
        await connectorSync.syncConnector(app, MODEL, c, { _deps: h._deps });
        assert.equal(claim.watermark, since);
        await assert.rejects(() => connectorSync.syncConnector(app, MODEL, c, { _deps: h._deps }), /busy/);
        assert.equal(claim.threadProgress.window.pageToken, '100');
        do {
            await connectorSync.syncConnector(app, MODEL, c, { _deps: h._deps });
        } while (claim.threadProgress.window);
        assert.equal(claim.watermark, newest);
        assert.equal(written.size, total);
        await connectorSync.syncConnector(app, MODEL, c, { _deps: h._deps });
        assert.equal(claim.watermark, arrived);
        assert.deepEqual(offsets, total === 101 ? [0, 100, 100, 0] : [0, 100, 100, 200, 0]);
        assert.equal(hooks.length, total + 1);
        assert.equal(new Set(hooks).size, total + 1);
    }
});

test('initial page two dispatches only live replies, once, across the next sweep', async () => {
    const until = '2026-10-19T10:00:00.000Z';
    const rows = ['2026-10-18T10:00:00Z', '2026-10-19T10:03:00Z'].map((received_at, i) =>
        ({ id: 'm' + i, received_at, direction: 'inbound', _parentIndex: 0 }));
    const events = [];
    for (const initial of [true, false]) {
        const run = { meta: { searchCount: 1, mailboxWindow: { initial, until } }, grains: [
            { level: 0, rows: [{ id: 't1', subject: 'Initial' }] }, { level: 1, rows },
        ] };
        const h = harness(run, initial ? [] : ['t1', 'm0', 'm1']);
        h._deps.runNewRecordHook = async (_a, _m, _c, news) => events.push(...news.message.map(r => r.values.ext_id));
        await connectorSync.syncConnector(app, MODEL, mailbox({ onNewRecord: HOOK }), { _deps: h._deps });
    }
    assert.deepEqual(events, ['m1']);
});
