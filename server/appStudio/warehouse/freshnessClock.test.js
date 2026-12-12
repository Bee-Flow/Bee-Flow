'use strict';

/**
 * One clock for the freshness of a source (freshness.mts sourceLagNow), read the same way by the
 * Sources tab (warehouseService.mts), the model tables (modelTables.mts), the pass that keeps the
 * state and sends the notices (freshnessPass.mts) and the go-live watch (freshnessSignal.mts):
 * a quiet push source is fresh everywhere, a push source with an old waiting event is late
 * everywhere, a model table whose sources load on time but change nothing stays fresh, and the pass
 * reads each app's model once and its inbox once.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/freshnessClock.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { sourceLagNow } = require('./freshness.mts');
const { freshnessPass } = require('./freshnessPass.mts');
const { lateOf } = require('./freshnessSignal.mts');
const { warehouseOverview } = require('./warehouseService.mts');
const { modelTablesView } = require('./modelTables.mts');

const NOW = Date.parse('2026-12-12T12:00:00.000Z');
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const APP = { id: 'app-f', userId: 'owner-f', organizationId: null };

const RAW = { id: 'tbl_rawf01', key: 'events_raw', name: 'Events (raw)', layer: 'raw', fields: [{ id: 'fld_f1', key: 'code', name: 'Code', type: 'text' }] };
const MODEL_TABLE = { id: 'tbl_modf01', key: 'events', name: 'Events', layer: 'model', recipe: { steps: [{ from: RAW.id }], refresh: 'after_upstream' }, freshness: { warnAfterMinutes: 10, errorAfterMinutes: 30 }, fields: [{ id: 'fld_f2', key: 'code', name: 'Code', type: 'text' }] };
const sourceOf = (kind) => ({ id: 'src_f', name: 'Events', kind, url: 'https://api.example.test/e', load: { target: RAW.id, strategy: kind === 'push' ? 'push' : 'full', key: ['code'], freshness: { targetMinutes: 5 } } });
const modelOf = (kind) => ({ tables: [RAW, MODEL_TABLE], connectors: [sourceOf(kind)] });

const run = (over) => ({ jobId: 'j', kind: 'load', lane: 'write', tableId: RAW.id, sourceId: 'src_f', status: 'done', trigger: 'schedule', attempt: 1, truncated: false, errorCode: null, error: null,
    queuedAt: null, startedAt: null, endedAt: null, durationMs: null, lagSeconds: 0, rowsIn: 0, inserted: 0, updated: 0, deleted: 0, rejected: 0, ...over });

/** The three readers of one app, with the loads, the refreshes and the waiting events given. */
async function readings({ kind, loads, refreshes, waiting }) {
    const model = modelOf(kind);
    const ages = async (_app, ids) => new Map(ids.map((id) => [id, waiting]));
    const realNow = Date.now;
    Date.now = () => NOW;
    try {
        const overview = await warehouseOverview(APP, {
            getModel: async () => model, availability: async () => ({ ok: true, tier: 'managed', consent: null }), appEngine: async () => 'pg', serverEngine: () => 'pg',
            states: { statesOf: async () => new Map() }, queue: { listRuns: async () => loads }, rowCounts: async () => ({}), waitingAges: ages,
        });
        const tables = await modelTablesView(APP, {
            getModel: async () => model, rowCounts: async () => ({}), read: async () => [], queryAi: async () => false, waitingAges: ages,
            availability: async () => ({ ok: true, tier: 'managed', consent: null }), appEngine: async () => 'pg', serverEngine: () => 'pg',
            queue: { listRuns: async (_id, o) => (o.kind === 'refresh' ? refreshes : loads) },
        });
        const states = [];
        const last = loads.find((r) => r.status === 'done') ?? null;
        await freshnessPass({
            goals: async () => [{ appId: APP.id, sourceId: 'src_f', ownerId: APP.userId, orgId: null, state: null, targetMinutes: 5, lagSeconds: last?.lagSeconds ?? null, endedAt: last?.endedAt ?? null }],
            model: async () => model, waitingAges: async (_a, _o, ids) => ages(null, ids), availability: async () => true, now: () => NOW,
            setState: async (_a, _s, state) => { states.push(state); }, notify: async () => {},
        });
        return { panel: overview.sources[0].freshness.state, modelTable: tables.tables[0].freshness, pass: states[0] ?? 'fresh' };
    } finally {
        Date.now = realNow;
    }
}

test('a quiet push source is fresh in the Sources tab, in the model table on it and in the pass; an old waiting event makes all three say so', async () => {
    const loads = [run({ startedAt: ago(121), endedAt: ago(120), inserted: 3 })];
    const refreshes = [run({ kind: 'refresh', tableId: MODEL_TABLE.id, sourceId: null, startedAt: ago(119), endedAt: ago(119) })];
    assert.deepEqual(await readings({ kind: 'push', loads, refreshes, waiting: 0 }), { panel: 'fresh', modelTable: 'fresh', pass: 'fresh' });
    // An event waits for 15 minutes: the source is behind its goal of 5, the model table behind its warning of 10.
    assert.deepEqual(await readings({ kind: 'push', loads, refreshes, waiting: 900 }), { panel: 'late', modelTable: 'behind', pass: 'late' });
    assert.equal(sourceLagNow({ push: true, lastDone: { lagSeconds: 0, endedAt: ago(120) }, oldestWaitingSeconds: 0 }, NOW), 0, 'the time since the last load does not make a push source behind');
    assert.equal(sourceLagNow({ push: true, lastDone: null, oldestWaitingSeconds: null }, NOW), null, 'an inbox that could not be read is not known');
});

test('a model table is as fresh as its sources when nothing changed since its last refresh; a change after it makes the refresh\'s age count', async () => {
    // A source that loads every minute and changes nothing: the last change was two hours ago, refreshed right after.
    const quiet = [run({ startedAt: ago(2), endedAt: ago(1), lagSeconds: 60 }), run({ startedAt: ago(121), endedAt: ago(120), lagSeconds: 60, inserted: 5 })];
    const refreshes = [run({ kind: 'refresh', tableId: MODEL_TABLE.id, sourceId: null, startedAt: ago(119), endedAt: ago(119) })];
    assert.deepEqual(await readings({ kind: 'rest', loads: quiet, refreshes, waiting: 0 }), { panel: 'fresh', modelTable: 'fresh', pass: 'fresh' });
    // A load that changed rows after the refresh began, and no refresh since: the table is as old as that refresh.
    const changed = [run({ startedAt: ago(2), endedAt: ago(1), lagSeconds: 60, updated: 1 }), ...quiet.slice(1)];
    assert.equal((await readings({ kind: 'rest', loads: changed, refreshes, waiting: 0 })).modelTable, 'late');
});

test('the watch reads the time a run ended as a Date or as a text, and a push source by its oldest waiting event', () => {
    const conns = [sourceOf('rest')];
    const row = (endedAt) => ({ source_id: 'src_f', fresh_target_minutes: 5, lag_seconds: 30, ended_at: endedAt });
    assert.deepEqual(lateOf(row(new Date(Date.parse(ago(20)))), conns, [RAW], null, NOW), [{ name: 'Events (raw)', lagMinutes: 21, targetMinutes: 5 }]);
    assert.deepEqual(lateOf(row(ago(20)), conns, [RAW], null, NOW), [{ name: 'Events (raw)', lagMinutes: 21, targetMinutes: 5 }], 'a text is read too');
    assert.deepEqual(lateOf(row(ago(20)), [sourceOf('push')], [RAW], new Map([['src_f', 600]]), NOW), [{ name: 'Events (raw)', lagMinutes: 10, targetMinutes: 5 }]);
});

test('the pass reads each app\'s model once and the waiting events of all its push sources in one go', async () => {
    const asked = { model: [], waiting: [] };
    const pushes = ['src_p1', 'src_p2'];
    const model = { tables: [RAW], connectors: [...pushes.map((id) => ({ id, kind: 'push', load: { target: RAW.id } })), { id: 'src_r', kind: 'rest', load: { target: RAW.id } }] };
    const goal = (appId, sourceId) => ({ appId, sourceId, ownerId: 'o', orgId: null, state: null, targetMinutes: 5, lagSeconds: 0, endedAt: ago(1) });
    await freshnessPass({
        goals: async () => [goal('a1', 'src_p1'), goal('a1', 'src_r'), goal('a1', 'src_p2'), goal('a2', 'src_r')],
        model: async (appId) => { asked.model.push(appId); return model; },
        waitingAges: async (appId, _o, ids) => { asked.waiting.push([appId, [...ids]]); return new Map(ids.map((id) => [id, 0])); },
        availability: async () => true, now: () => NOW, setState: async () => {}, notify: async () => {},
    });
    assert.deepEqual(asked.model, ['a1', 'a2']);
    assert.deepEqual(asked.waiting, [['a1', pushes]]);
});
