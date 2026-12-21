/**
 * routes/studioApps/goLive.mts over a real Express app (routeHarness): a request for a second
 * person is about the publication of the draft, or, with the model the editor is about to save,
 * about that data model save.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/goLive.test.js
 */

'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert');
const { serve } = require('../../testUtils/routeHarness');
const { makeGoLiveRouter } = require('./goLive.mts');

const pass = (req, res, next) => next();
const asked = [];
const answer = { ok: true, approvalId: 'apr_1', approvers: 1 };
const app = serve('/api/studio-apps', makeGoLiveRouter({
    requireAuth: pass, requireManageApps: pass, gateOwnedApp: pass,
    getApp: async (id) => (id === 'app_1' ? { id, userId: 'owner', organizationId: 'org_1', definition: {} } : null),
    canWrite: () => true,
    userOf: () => 'owner',
    gate: () => ({
        askForSecondPerson: async (input, keys) => { asked.push({ about: 'publication', keys }); return answer; },
        waitingPublication: (appId) => (appId === 'app_1' ? { state: 'waiting', since: '2026-12-11T10:00:00.000Z', endedAt: null, msg: { key: 'studio_golive.waiting_running' }, text: 'The check runs.' } : null),
    }),
    progress: async () => ({ running: true, done: 1, total: 3, startedAt: '2026-12-11T10:00:01.000Z' }),
    modelGate: () => ({ askForModelSecondPerson: async (input) => { asked.push({ about: 'model', keys: input.keys, stored: input.currentModel, next: input.nextModel }); return answer; } }),
    loadModel: async () => ({ tables: [] }),
}), { user: { id: 'owner' } });

after(() => app.close());

test('the preview gives the owner only a yes/no organisation hint and uses the real group fallback', async (t) => {
    const calls = [];
    const users = {
        getUser: async id => { calls.push(id); return { groups: id === 'group_owner' ? '["group_a"]' : [] }; },
        getAllGroups: async () => [{ id: 'group_a', organizationId: 'org_private' }],
    };
    const preview = serve('/api/studio-apps', makeGoLiveRouter({
        requireAuth: pass, requireManageApps: pass,
        gateOwnedApp: (req, res, next) => {
            if (req.params.id === 'builder') Object.assign(res.locals, { buildRole: 'builder', ownedApp: { id: 'builder' } });
            next();
        },
        getApp: async id => ({ id, userId: id === 'builder' ? 'owner' : id, definition: {}, organizationId: id === 'stamped' ? 'org_app' : null }),
        canWrite: () => true,
        userOf: req => req.params.id,
        gate: () => ({ previewGoLive: async () => ({ outcome: 'pass' }) }),
        audience: { userStore: users, validateSharedGroupsForOrg: async (_, groups) => groups },
    }), { user: { id: 'owner' } });
    t.after(() => preview.close());
    const read = async id => {
        const answer = await preview.call('GET', '/api/studio-apps/' + id + '/golive');
        assert.strictEqual(answer.status, 200);
        return answer.body;
    };
    assert.deepStrictEqual(await read('unassigned'), { outcome: 'pass', hasPublishingOrganization: false });
    assert.deepStrictEqual(await read('group_owner'), { outcome: 'pass', hasPublishingOrganization: true });
    assert.deepStrictEqual(await read('stamped'), { outcome: 'pass', hasPublishingOrganization: true });
    assert.deepStrictEqual(await read('builder'), { outcome: 'pass' });
    assert.strictEqual((await preview.call('GET', '/api/studio-apps/builder/golive?sharedGroups=%5B%5D')).status, 403);
    assert.deepStrictEqual(calls, ['unassigned', 'group_owner']);
});

test('a request for a second person is about the publication, or about the model save it names', async () => {
    const publication = await app.call('POST', '/api/studio-apps/app_1/golive/approval', { body: { keys: ['tests_red'] } });
    const save = await app.call('POST', '/api/studio-apps/app_1/golive/approval', { body: { keys: ['table_wider:sales:orders.read'], model: { tables: [{ id: 'tbl_a', key: 'a', fields: [] }] } } });
    assert.deepStrictEqual([publication.status, save.status], [201, 201]);
    assert.deepStrictEqual(asked.map((a) => [a.about, a.keys]), [['publication', ['tests_red']], ['model', ['table_wider:sales:orders.read']]]);
    assert.deepStrictEqual(asked[1].stored, { tables: [] }, 'judged against the model as it is stored');
});

test('the editor follows a waiting publication: its sentence and how far the round is; another app is unknown', async () => {
    const res = await app.call('GET', '/api/studio-apps/app_1/golive/waiting');
    assert.strictEqual(res.status, 200);
    const { waiting, round } = res.body;
    assert.deepStrictEqual([waiting.state, waiting.msg, round], ['waiting', { key: 'studio_golive.waiting_running' }, { running: true, done: 1, total: 3, startedAt: '2026-12-11T10:00:01.000Z' }]);
    assert.strictEqual((await app.call('GET', '/api/studio-apps/app_2/golive/waiting')).status, 404);
});
