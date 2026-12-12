/**
 * Making an older publication the live version again (POST /:id/versions/:versionId/republish),
 * through the route and the real rollback (appStudio/goLive/rollback.mts) with its collaborators
 * replaced: the route is owner-only and passes a refusal on with its status, code, sentence and the
 * fields it names. The rollback's own order of work is tested in appStudio/goLive/rollback.test.js.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/republish.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'validation-test-session-secret-000000';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../../testUtils/routeHarness');
const { emptyDefinition } = require('../../appStudio/componentSpecs');
const { variant, sampleDef, sampleModel } = require('../../appStudio/goLive/goLive.testkit');
const rollback = require('../../appStudio/goLive/rollback.mts');

const APP_ID = '5b0a7c1e-0000-4000-8000-000000000003';
const withoutNote = () => variant((_d, m) => { m.tables[0].fields = m.tables[0].fields.filter((f) => f.key !== 'note'); }).model;

const w = { model: sampleModel(), moved: [], audits: [] };
rollback.init({
    reports: () => ({
        publicationById: async (_appId, id) => (id === 'ver-1' ? { id, definition: sampleDef(), dataModel: sampleModel(), publishedVersion: 1, reportId: null, createdAt: null }
            // A publication that opened one more screen to anonymous visitors than the live version does.
            : id === 'ver-0' ? { id, definition: variant((d) => { d.publicAccess.screenIds.push('scr_orders'); }).def, dataModel: sampleModel(), publishedVersion: 0, reportId: null, createdAt: null } : null),
        publishedRows: async () => [],
        saveReport: async () => ({ id: 'r' }),
    }),
    loadModel: async () => w.model,
    republish: async (appId, versionId) => { w.moved.push(versionId); return { ok: true, app: { id: appId }, snapshot: { id: versionId }, before: { publishedVersion: 2, publishedAt: null, snapshotId: 'ver-2' } }; },
    syncTriggers: async () => {}, syncWebhooks: async () => {},
    audit: async (entry) => { w.audits.push(entry); },
    startWatch: async () => null,
    runSmoke: () => ({ tests: Promise.resolve(0), done: Promise.resolve(null) }),
});
test.after(() => rollback.init());

let owner = h.USER.id;
const { api } = h.routeUnderTest(test, '/api/studio-apps', () => require('../studioApps'), {
    gates: { resolveUserOrgIds: async () => new Set(['org1']) },
    answer: (sql) => {
        if (sql.trimStart().toUpperCase().startsWith('SELECT') && sql.includes('FROM studio_apps')) {
            return { rows: [{ id: APP_ID, user_id: owner, organization_id: 'org1', project_id: null, name: 'App', is_published: true, definition: emptyDefinition('Now'), published_definition: sampleDef(), definition_version: 4 }] };
        }
        return undefined;
    },
});
const url = (/** @type {string} */ versionId) => `/api/studio-apps/${APP_ID}/versions/${versionId}/republish`;

test('the owner makes a publication live again, and it is audited', async () => {
    owner = h.USER.id;
    w.model = sampleModel();
    const res = await api.call('POST', url('ver-1'), { body: {} });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(res.body.snapshotId, 'ver-1');
    assert.strictEqual(res.body.publishedVersion, 1);
    assert.deepStrictEqual(w.moved, ['ver-1']);
    assert.strictEqual(w.audits.at(-1).actorId, h.USER.id);
});

test('a version that reads a removed field is refused with a sentence naming it, and nothing moves', async () => {
    owner = h.USER.id;
    w.model = withoutNote();
    const before = w.moved.length;
    const res = await api.call('POST', url('ver-1'), { body: {} });
    assert.strictEqual(res.status, 409, JSON.stringify(res.body));
    assert.strictEqual(res.body.code, 'golive.model_mismatch');
    assert.match(res.body.error, /“Orders › note”/);
    assert.deepStrictEqual(res.body.details.missingFields, [{ table: 'orders', field: 'note' }]);
    assert.deepStrictEqual(res.body.details.msgs.map((x) => x.key), ['studio_golive.rollback_missing_one', 'studio_golive.rollback_add_back_one']);
    assert.strictEqual(w.moved.length, before);
});

test('an unknown version answers 404; someone else\'s app answers 404 and nothing moves', async () => {
    owner = h.USER.id;
    w.model = sampleModel();
    assert.strictEqual((await api.call('POST', url('ver-nope'), { body: {} })).status, 404);
    owner = 'someone-else';
    const before = w.moved.length;
    assert.strictEqual((await api.call('POST', url('ver-1'), { body: {} })).status, 404);
    assert.strictEqual(w.moved.length, before);
});

test('a version that gives more access than the live one answers the lines of the check, and goes live with them acknowledged', async () => {
    owner = h.USER.id;
    w.model = sampleModel();
    const before = w.moved.length;
    const asked = await api.call('POST', url('ver-0'), { body: {} });
    assert.strictEqual(asked.status, 409, JSON.stringify(asked.body));
    assert.strictEqual(asked.body.code, 'golive.needs_ack');
    assert.strictEqual(w.moved.length, before, 'nothing moved');
    const res = await api.call('POST', url('ver-0'), { body: { goLiveAcks: asked.body.goLive.missingAcks } });
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(w.moved.slice(before), ['ver-0']);
});
