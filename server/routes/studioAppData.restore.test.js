/**
 * Putting a removed table of a LIVE app back (POST /:id/data/tables/:tableId/restore): the restore is
 * a data model save, so the check before publication (appStudio/goLive/modelGate.mts, the real one
 * here) asks the owner to acknowledge that the table's roles get their rights back. Without the
 * answers the route says so the way PUT /schema does (`goLive`: sentence, lines, what is missing),
 * so the table panel can open the same dialog; with them the table comes back.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioAppData.restore.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../testUtils/routeHarness');
const { storeError } = require('../stores/lib/storeError');
const { checkModelSave } = require('../appStudio/goLive/modelGate.mts');
const { sampleDef, sampleModel } = require('../appStudio/goLive/goLive.testkit');

const APP_ID = '5b0a7c1e-0000-4000-8000-0000000000ab';
const ORDERS = sampleModel().tables[0];

const { db, api } = h.routeUnderTest(test, '/api/studio-apps', () => require('./studioAppData'), {
    answer: (sql) => {
        if (/^\s*SELECT\b/i.test(sql) && /FROM studio_apps\b/i.test(sql)) {
            return { rows: [{ id: APP_ID, user_id: h.USER.id, organization_id: 'org1', name: 'Orders', definition: {}, engine: 'pg' }] };
        }
        if (/FROM studio_app_restore_points/i.test(sql)) {
            return { rows: [{
                id: 'rp_orders', app_id: APP_ID, table_id: ORDERS.id, table_key: ORDERS.key, kind: 'table', fields: '[]',
                table_def: JSON.stringify(ORDERS), rows: 3, model_version: 2, created_at: '2026-12-10T00:00:00.000Z',
                expires_at: '2027-01-09T00:00:00.000Z', restored_at: null,
            }] };
        }
        return undefined;
    },
});

/** The model as it is stored now: the live app's tables without Orders, which was removed. */
const withoutOrders = () => ({ ...sampleModel(), tables: [] });

const gateDeps = {
    getApp: async () => ({ id: APP_ID, userId: h.USER.id, organizationId: 'org1', isPublished: true, publishedDefinition: sampleDef() }),
    appState: async () => ({ policy: 'warn', baselineAt: null, preexisting: false }),
    orgMinimum: async () => null,
    listRemovedNames: async () => [{ kind: 'table', name: 'orders', reason: 'not needed' }],
    recordRemovedNames: async (_a, names) => names.length,
    secondAcks: async () => [],
    audit: async () => {},
};

/** The store's save with the real check before publication in front of it, as boot installs it. */
function withGatedSave(fn) {
    const store = require('../stores/studioAppDataStore');
    const real = { get: store.getDataModel, save: store.saveDataModel };
    const saves = [];
    store.getDataModel = async () => ({ model: withoutOrders(), modelVersion: 2 });
    store.saveDataModel = async (appId, ownerId, model, opts) => {
        const verdict = await checkModelSave({ appId, ownerId, currentModel: withoutOrders(), nextModel: model, goLive: opts.goLive, restore: opts.restore }, gateDeps);
        if (verdict && !('after' in verdict)) throw storeError(verdict.status, verdict.code, verdict.message, verdict.details);
        saves.push({ model, opts });
        return { ok: true, version: 3, restored: 3 };
    };
    return fn(saves).finally(() => { store.getDataModel = real.get; store.saveDataModel = real.save; });
}

const restore = (body = {}) => api.call('POST', `/api/studio-apps/${APP_ID}/data/tables/${ORDERS.id}/restore`, { body });

test('without the acknowledgements the restore answers what the check asks, as a save does', async () => {
    await db.settle();
    await withGatedSave(async (saves) => {
        const res = await restore();
        assert.strictEqual(res.status, 409, JSON.stringify(res.body));
        assert.strictEqual(res.body.code, 'golive.needs_ack');
        assert.ok(res.body.goLive.missingAcks.length > 0, 'the lines the owner acknowledges');
        assert.ok(res.body.goLive.missingAcks.every((k) => k.startsWith('table_wider:')), JSON.stringify(res.body.goLive.missingAcks));
        // Every line and the sentence carry a key with values: the dialog says them in the person's language.
        assert.ok(res.body.goLive.lines.every((l) => l.msg && typeof l.msg.key === 'string'));
        assert.strictEqual(typeof res.body.goLive.sentenceMsg.key, 'string');
        assert.strictEqual(res.body.msg.key, res.body.goLive.sentenceMsg.key);
        // The model the restore would save: a request for a second person names the save by it.
        assert.deepStrictEqual(res.body.goLive.model.tables.map((t) => t.id), [ORDERS.id]);
        assert.deepStrictEqual(saves, [], 'nothing was saved');
    });
});

test('with the acknowledgements the table comes back, and they reach the save', async () => {
    await db.settle();
    await withGatedSave(async (saves) => {
        const asked = await restore();
        const acks = asked.body.goLive.missingAcks;
        const res = await restore({ goLiveAcks: acks });
        assert.strictEqual(res.status, 200, JSON.stringify(res.body));
        assert.deepStrictEqual([res.body.success, res.body.restored], [true, 3]);
        assert.strictEqual(saves.length, 1);
        assert.deepStrictEqual(saves[0].opts.goLive.acks, acks);
        assert.strictEqual(saves[0].opts.goLive.actorId, h.USER.id);
        assert.deepStrictEqual(saves[0].model.tables.map((t) => t.id), [ORDERS.id]);
        assert.deepStrictEqual(saves[0].opts.restore, [{ pointId: 'rp_orders', tableId: ORDERS.id }]);
    });
});
