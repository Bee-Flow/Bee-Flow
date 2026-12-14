'use strict';

/**
 * What goes with near-live data: the `dataReady` trigger (its words, its version, its capture in a
 * test and its start after a load), a load announcing itself, and the refusal of group models on a
 * source that loads too often.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/nearLive.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { triggerKind, triggerKinds, checkKind } = require('../triggers/triggerKinds.mts');
const { canonTriggers, validateTriggers } = require('../triggers/triggerSpec.mts');
const { requiredSchemaVersion } = require('../schemaSince.mts');
const { DATA_READY_SINCE } = require('../triggers/dataReadyWord.mts');
const { announceDataReady, captureDataReady } = require('./dataReady.mts');
const { runInTwin } = require('../triggers/wouldFire.mts');
const { onLoadFinished, announceLoadFinished, _forgetLoadListener } = require('./loadEvents.mts');
const { groupNearLiveErrors } = require('../dataModel/groupGate.mts');
const { warehouseModelErrors } = require('../dataModel/warehouseValidate.mts');
const { SCHEMA_VERSION_CURRENT } = require('../componentSpecs');

const TRIGGER = { id: 'trg_ready', kind: 'dataReady', actionId: 'a_notify', tableId: 'tbl_orders' };

test('dataReady is a kind of trigger with its own field, that a test captures and never delivers', () => {
    const kind = triggerKind('dataReady');
    assert.ok(kind && triggerKinds().some((k) => k.kind === 'dataReady'));
    assert.equal(kind.test, 'capture');
    assert.deepEqual(kind.fields, ['tableId']);
    assert.equal(kind.nextFireAt, undefined, 'it fires on an event, never by time');
    assert.deepEqual(kind.refusedKinds, ['http_request', 'send_view'], 'what a source delivers does not leave again over HTTP, nor start a delivery of a report');
    assert.throws(() => checkKind({ ...kind, test: undefined }), /"test" says what it does in a test/);
    const repairs = [];
    const out = canonTriggers([TRIGGER, { id: 'trg_bad', kind: 'dataReady', actionId: 'a_notify' }], (code) => repairs.push(code), { renameMap: new Map() });
    assert.deepEqual(out, [TRIGGER]);
    assert.deepEqual(repairs, ['triggers.data_ready_invalid']);
    const findings = [];
    validateTriggers([TRIGGER], { def: { actions: { a_notify: { kind: 'sequence', steps: [{ kind: 'create_record', tableId: 'tbl_other', values: {} }] } } }, dataModel: { tables: [{ id: 'tbl_other' }] }, pushE: (f) => findings.push(f.code), pushW: () => {} });
    assert.deepEqual(findings, ['triggers.data_ready_invalid'], 'a table that is not in the data model');
});

test('a definition with a dataReady trigger is stored as the version that introduced it, so an older installation refuses it', () => {
    const def = { triggers: [TRIGGER] };
    assert.equal(requiredSchemaVersion(def), DATA_READY_SINCE);
    assert.ok(requiredSchemaVersion({ triggers: [{ id: 'trg_s', kind: 'schedule', actionId: 'a', schedule: { everyMinutes: 5 } }] }) < DATA_READY_SINCE);
    assert.ok(DATA_READY_SINCE <= SCHEMA_VERSION_CURRENT, 'this installation reads it');
    const { isNewerSchemaVersion } = require('../../shared/appDefinition/schemaEnvelope.mjs');
    assert.equal(isNewerSchemaVersion({ schemaVersion: requiredSchemaVersion(def) }, DATA_READY_SINCE - 1), true, 'an installation that reads one version less refuses it before anything is written (422)');
    assert.equal(isNewerSchemaVersion({ schemaVersion: requiredSchemaVersion(def) }, DATA_READY_SINCE), false);
});

const deps = (rows, fired) => ({
    triggers: () => ({ listForApp: async () => rows }),
    fire: () => ({}),
    fireTrigger: async (row) => { fired.push(row.triggerId); return 'fired'; },
    now: () => Date.parse('2026-12-11T10:00:00Z'),
});
const armed = (over = {}) => ({ appId: 'app-1', triggerId: 'trg_ready', kind: 'dataReady', state: 'armed', config: { tableId: 'tbl_orders' }, ...over });

test('a load that changed rows starts the action of the armed dataReady trigger of that table, and nothing else does', async () => {
    const fired = [];
    const d = deps([armed(), armed({ triggerId: 'trg_other', config: { tableId: 'tbl_other' } }), armed({ triggerId: 'trg_paused', state: 'paused' }), armed({ triggerId: 'trg_rec', kind: 'record' })], fired);
    assert.equal(await announceDataReady({ appId: 'app-1', tableId: 'tbl_orders', changed: 3 }, d), 1);
    assert.deepEqual(fired, ['trg_ready']);
    assert.equal(await announceDataReady({ appId: 'app-1', tableId: 'tbl_orders', changed: 0 }, d), 0, 'a load that found nothing new starts nothing');
    assert.deepEqual(fired, ['trg_ready']);
});

test('in a test dataReady counts as fired and starts no action', async () => {
    const fired = [];
    const draft = [TRIGGER, { ...TRIGGER, id: 'trg_off', enabled: false }, { ...TRIGGER, id: 'trg_x', tableId: 'tbl_x' }, { id: 'trg_r', kind: 'record', tableId: 'tbl_orders' }];
    const { run, done } = runInTwin('twin-1', new Map(), async (twin) => {
        assert.equal(captureDataReady(twin, draft, 'tbl_orders'), 1);
        // The announcement of a real load inside a test run starts nothing either.
        assert.equal(await announceDataReady({ appId: 'twin-1', tableId: 'tbl_orders', changed: 5 }, deps([armed()], fired)), 0);
        return 'ok';
    });
    await done;
    assert.equal(run.fired.count, 1);
    assert.deepEqual(run.fired.items, [{ triggerId: 'trg_ready', tableId: 'tbl_orders', event: 'dataReady', rowId: '' }]);
    assert.deepEqual(fired, []);
});

test('a finished load announces itself to its listeners; one that throws does not stop the next', async () => {
    const heard = [];
    onLoadFinished('test_a', async () => { throw new Error('a value that must not be logged'); });
    onLoadFinished('test_b', async (e) => { heard.push(e.tableId); });
    try {
        await announceLoadFinished({ appId: 'a', orgId: null, ownerId: 'o', sourceId: 's', tableId: 'tbl_1', tableKey: 'k', jobId: '1', rowsIn: 1, changed: 1, truncated: false, cursor: null, finishedAt: 1 });
        assert.deepEqual(heard, ['tbl_1']);
    } finally {
        _forgetLoadListener('test_a'); _forgetLoadListener('test_b');
    }
});

const GROUP_MODEL = (everyMinutes, strategy = 'full') => ({
    modelVersion: 2,
    tables: [
        { id: 'tbl_raw', key: 'orders_raw', name: 'Orders (raw)', layer: 'raw', fields: [{ id: 'f1', key: 'id', type: 'text' }] },
        { id: 'tbl_mid', key: 'orders_clean', name: 'Orders clean', layer: 'model', recipe: { steps: [{ from: 'orders_raw' }] } },
        { id: 'tbl_grp', key: 'orders_per_month', name: 'Orders per month', layer: 'model', recipe: { steps: [{ from: 'orders_clean' }, { group: { by: ['month'] } }], refresh: 'after_upstream' } },
    ],
    connectors: [{ id: 'conn_a', kind: strategy === 'push' ? 'push' : 'rest', name: 'Orders', load: { target: 'tbl_raw', strategy, key: ['id'], ...(everyMinutes ? { schedule: { everyMinutes } } : {}) } }],
});

test('a group model that refreshes after a source that loads every minute (or takes pushes) is refused with a sentence; a slower source is not', () => {
    const [sentence] = groupNearLiveErrors(GROUP_MODEL(1), 15);
    assert.match(sentence, /^The table "Orders per month" groups its rows and refreshes after its input loads, but the source "Orders" loads every 1 minute\./);
    assert.match(sentence, /every 15 minutes or less often/);
    assert.match(sentence, /STUDIO_WH_GROUP_MIN_UPSTREAM_MINUTES/);
    assert.match(groupNearLiveErrors(GROUP_MODEL(0, 'push'), 15)[0], /takes pushed events all the time/);
    assert.deepEqual(groupNearLiveErrors(GROUP_MODEL(15), 15), []);
    assert.deepEqual(groupNearLiveErrors(GROUP_MODEL(60), 15), []);
    assert.deepEqual(groupNearLiveErrors(GROUP_MODEL(undefined), 15), [], 'a source that only loads by hand');
    assert.deepEqual(groupNearLiveErrors(GROUP_MODEL(1), 0), [], '0 lifts the gate');
    const notGrouped = GROUP_MODEL(1);
    notGrouped.tables[2].recipe = { steps: [{ from: 'orders_clean' }], refresh: 'after_upstream' };
    assert.deepEqual(groupNearLiveErrors(notGrouped, 15), [], 'only a group is refused');
    // The validator says it with the other errors of the model.
    assert.ok(warehouseModelErrors(GROUP_MODEL(1)).some((e) => /groups its rows and refreshes after its input loads/.test(e)));
    assert.ok(!warehouseModelErrors(GROUP_MODEL(30)).some((e) => /groups its rows/.test(e)));
});

test('a database or push source is a word of the data model: a push source needs its version, a database its block', () => {
    const raw = { id: 'tbl_raw', key: 'p_raw', name: 'P', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} }, fields: [{ id: 'f1', key: 'id', type: 'text' }, { id: 'f2', key: 'v', type: 'number' }] };
    const push = (load, extra = {}) => ({ modelVersion: 2, tables: [raw], connectors: [{ id: 'conn_p', kind: 'push', name: 'P', load: { target: 'tbl_raw', strategy: 'push', key: ['id'], version: { field: 'v', kind: 'number' }, ...load }, ...extra }] });
    assert.deepEqual(warehouseModelErrors(push({})), []);
    assert.ok(warehouseModelErrors(push({ version: undefined })).some((e) => /version is required/.test(e)));
    assert.ok(warehouseModelErrors(push({ version: { field: 'nothere', kind: 'number' } })).some((e) => /version.field must be a field/.test(e)));
    assert.ok(warehouseModelErrors(push({ schedule: { everyMinutes: 5 } })).some((e) => /schedule is not for strategy "push"/.test(e)));
    assert.ok(warehouseModelErrors(push({ deletes: 'tombstoneField' })).some((e) => /deletes is not for strategy "push"/.test(e)));
    assert.ok(warehouseModelErrors(push({ strategy: 'full' })).some((e) => /kind "push" loads with strategy "push"/.test(e)));
    const { pushConnectorErrors } = require('./databaseSourceRules.mts');
    assert.ok(pushConnectorErrors({ id: 'conn_p', kind: 'push', url: 'https://x.example.test', load: {} }, 'c', 100, () => {}).some((e) => /does not take: url/.test(e)), 'a push source has no address');
    assert.deepEqual(warehouseModelErrors(push({ freshness: { targetMinutes: 5 } })), []);
    assert.ok(warehouseModelErrors(push({ freshness: { targetMinutes: 0 } })).some((e) => /freshness.targetMinutes/.test(e)));
    assert.ok(warehouseModelErrors({ ...push({}), modelVersion: 1 }).some((e) => /need modelVersion 2/.test(e)), 'the words are version 2');
});

test('the gate reads a real recipe: the group step the compiler plans, over a push source and over one that loads every minute', () => {
    const { planRecipe } = require('../../core/dataEngine/queryCompilerRecipe.mts');
    const raw = { id: 'tbl_raw', key: 'orders_raw', name: 'Orders (raw)', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} }, fields: [{ id: 'f1', key: 'customer', type: 'text' }, { id: 'f2', key: 'total', type: 'number' }, { id: 'f3', key: 'at', type: 'datetime' }] };
    const grouped = { id: 'tbl_grp', key: 'revenue_month', name: 'Revenue per month', layer: 'model', access: { default: 'role', roles: {}, rowFilters: {} }, fields: [{ id: 'g1', key: 'month', type: 'number' }, { id: 'g2', key: 'revenue', type: 'number' }], recipe: { steps: [{ from: 'tbl_raw' }, { derive: { month: 'month(at)' } }, { group: { by: ['month'], aggregates: { revenue: 'sum(total)' } } }], refresh: 'after_upstream' } };
    const model = (load) => ({ modelVersion: 2, tables: [raw, grouped], connectors: [{ id: 'conn_a', kind: load.strategy === 'push' ? 'push' : 'rest', name: 'Orders', load: { target: 'tbl_raw', key: ['customer'], ...load } }] });
    assert.deepEqual(planRecipe(model({ strategy: 'full' }), grouped).errors, [], 'the recipe is one the compiler plans');
    assert.match(groupNearLiveErrors(model({ strategy: 'full', schedule: { everyMinutes: 1 } }), 15)[0], /loads every 1 minute/);
    assert.match(groupNearLiveErrors(model({ strategy: 'push', version: { field: 'total', kind: 'number' } }), 15)[0], /takes pushed events/);
    assert.deepEqual(groupNearLiveErrors(model({ strategy: 'full', schedule: { everyMinutes: 30 } }), 15), []);
});

test('a finished load queues the refresh of the model tables that follow its raw table: one path, and only when rows changed', async () => {
    const { queueAfterLoadEvent } = require('./refreshRun.mts');
    const raw = { id: 'tbl_raw', key: 'r', name: 'R', layer: 'raw', fields: [] };
    const follower = { id: 'tbl_f', key: 'f', name: 'F', layer: 'model', recipe: { steps: [{ from: 'tbl_raw' }], refresh: 'after_upstream' } };
    const manual = { id: 'tbl_m', key: 'm', name: 'M', layer: 'model', recipe: { steps: [{ from: 'tbl_raw' }], refresh: 'manual' } };
    const model = { modelVersion: 2, tables: [raw, follower, manual], connectors: [] };
    const queued = [];
    const d = { getApp: async () => ({ id: 'app-1', userId: 'u', organizationId: 'o' }), getModel: async () => model };
    const queue = { enqueue: async (j) => { queued.push(j); return { jobId: 'j', existing: false }; }, listRuns: async () => [{ tableId: 'tbl_m', status: 'done' }, { tableId: 'tbl_f', status: 'done' }] };
    assert.equal(await queueAfterLoadEvent({ appId: 'app-1', tableId: 'tbl_raw', changed: 0 }, d, queue), 0, 'nothing changed: nothing follows');
    assert.equal(await queueAfterLoadEvent({ appId: 'app-1', tableId: 'tbl_raw', changed: 2 }, d, queue), 1);
    assert.deepEqual(queued.map((j) => [j.tableId, j.kind, j.trigger]), [['tbl_f', 'refresh', 'upstream']]);
});

test('in a test run the dataReady announcement of a refresh counts and starts nothing', async () => {
    const { realRefreshDeps } = require('./refreshRun.mts');
    const { run, done } = runInTwin('twin-2', new Map(), async () => realRefreshDeps().ready({ appId: 'twin-2', tableId: 'tbl_orders', changed: 4 }));
    await done;
    assert.equal(run.fired.count, 0, 'a twin run never fires: captureDataReady counts');
});
