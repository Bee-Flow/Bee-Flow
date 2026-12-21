'use strict';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const { stageFixture, fresh, P, call, statusOf } = require('../../../testUtils/stageRoutes.fixture');

let pg, store, projects, w;
beforeEach(async () => {
    await fresh();
    ({ pg, store, projects, w } = stageFixture());
    await identityCatalog();
});

// Only the adjacent stores' columns that the identity queries read are needed.
async function identityCatalog() {
    await pg.exec(`
        CREATE TABLE IF NOT EXISTS project_solution_entities(project_id TEXT, entity_id TEXT, kind TEXT, retired_at TIMESTAMPTZ);
        CREATE TABLE IF NOT EXISTS automations(id TEXT, project_id TEXT, organization_id TEXT, user_id TEXT,
            is_active BOOLEAN, is_draft BOOLEAN, kind TEXT, live_version INT, deleted_at TIMESTAMPTZ);
        CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT, "displayName" TEXT, "organizationId" TEXT, status TEXT);
        CREATE TABLE IF NOT EXISTS integration_connections(id TEXT PRIMARY KEY, label TEXT, org_id TEXT, provider TEXT, status TEXT);
        CREATE TABLE IF NOT EXISTS connection_grants(connection_id TEXT, org_id TEXT, grantee_type TEXT, revoked_at TIMESTAMPTZ,
            expires_at TIMESTAMPTZ, resource_type TEXT, resource_id TEXT);
        INSERT INTO users VALUES ('de','team-editor',NULL,'org1','active') ON CONFLICT DO NOTHING;
        INSERT INTO integration_connections VALUES ('pool','Team','org1','http','active'), ('private','Private','org1','http','active'),
            ('other','Other','org2','http','active') ON CONFLICT DO NOTHING;
        INSERT INTO connection_grants VALUES ('pool','org1','org'), ('private','org1','user'), ('other','org2','org');
    `);
}

const grant = { enabled: true, allowHttp: true, allowWebhooks: false, connectionIds: ['pool'] };
const identityURL = (stage = 'uat') => P() + '/stages/' + stage + '/identity';
const configure = (policy, settingsVersion = 1, stage = 'uat') => call('oa', 'PUT', identityURL(stage), { settingsVersion, policy });

test('an organisation admin grants only shared HTTP connections, audited separately from the owner’s role', async () => {
    for (const actor of ['de', 'owner', 'se', 'sv']) {
        assert.ok([403, 404].includes(await statusOf(actor, 'GET', identityURL())));
        assert.ok([403, 404].includes(await statusOf(actor, 'PUT', identityURL(), { policy: grant, settingsVersion: 1 })));
    }
    const before = await call('oa', 'GET', identityURL());
    assert.equal(before.status, 200);
    assert.deepEqual(before.body.connections, [{ id: 'pool', label: 'Team' }]);
    assert.equal((await configure({ ...grant, connectionIds: ['private'] })).status, 409);
    assert.equal((await configure({ ...grant, connectionIds: ['other'] })).status, 409);
    assert.equal((await configure(grant)).status, 200);
    assert.equal((await configure(grant)).status, 409);
    const stage = await store.getStage(w.uat.projectId);
    assert.equal(stage.identityControllerId, 'owner');
    assert.equal(stage.runAsUserId, 'stage-principal:' + stage.projectId);
    const view = await call('sv', 'GET', P() + '/stages/uat');
    assert.equal(view.body.runAs.organization, true);
    assert.equal(view.body.canManageIdentity, undefined);
    assert.ok(!JSON.stringify(view.body).includes('pool'));
    const log = await pg.query('SELECT actor_id, action FROM project_activity WHERE project_id = $1 AND action = $2',
        [stage.projectId, 'stage_identity_updated']);
    assert.deepEqual(log.rows, [{ actor_id: 'oa', action: 'stage_identity_updated' }]);
    assert.equal((await configure(null, 2)).status, 200);
    assert.equal((await store.getStage(stage.projectId)).runAsUserId, 'owner');
});

async function stampAutomation() {
    assert.equal((await configure(grant)).status, 200);
    const { projectId, runAsUserId } = await store.getStage(w.uat.projectId);
    const ref = { id: 'active', projectId, organizationId: 'org1', userId: runAsUserId };
    await pg.query("UPDATE solution_stages SET current_release_id = 'rel' WHERE project_id = $1", [projectId]);
    await pg.query("INSERT INTO automations VALUES ('active',$1,'org1',$2,TRUE,FALSE,'automation',1,NULL)", [projectId, runAsUserId]);
    assert.equal(await store.principalGrantFor(ref), null);
    assert.equal(await store.notificationTargetFor(ref), null);
    await pg.query("INSERT INTO project_solution_entities VALUES ($1,'active','automation',NULL)", [projectId]);
    return ref;
}

test('one stamped release can run until its grant is disabled and never becomes a detached identity', async () => {
    const ref = await stampAutomation();
    assert.deepEqual(await store.principalGrantFor(ref), grant);
    assert.equal(await store.principalGrantFor({ ...ref, organizationId: 'other' }), null);
    assert.equal(await store.principalGrantFor({ ...ref, id: 'copy' }), null);
    assert.equal((await configure(null, 2)).status, 409);
    await assert.rejects(store.detachStage(ref.projectId, 'oa'), { code: 'stage_identity_attached' });
    assert.equal((await configure({ ...grant, enabled: false }, 2)).status, 200);
    assert.equal((await store.principalGrantFor(ref)).enabled, false);
});

test('errors follow the current active controller of the stamped stage without lending the controller execution rights', async () => {
    await pg.exec("INSERT INTO users VALUES ('owner','current-owner',NULL,'org1','active') ON CONFLICT DO NOTHING");
    const ref = await stampAutomation();
    const bells = [];
    const notifier = require('../../../core/automationRunner/runNotifications').makeRunNotifier({
        getStageTarget: automation => store.notificationTargetFor(automation),
        events: { countRecentMessages: async () => 0, recordNotificationEvents: async () => {} },
        getUser: async id => ({ id }),
        createBell: async notice => bells.push(notice),
        emailConfig: async () => ({ configured: false }),
        absoluteUrl: path => path,
        appPaths: require('../../../utils/appPaths'),
    });
    const error = () => notifier.notifyRunEvent(ref, 'onError', { runId: 'private-run', title: 'Private error' });
    assert.deepEqual((await error()).recipients, ['owner']);
    assert.equal((await configure(grant, 1, 'prd')).status, 200);
    for (const row of [w.uat, w.prd]) await projects.shareProject(row.projectId, 'user', 'de', 'editor');
    const { versions } = (await call('oa', 'GET', identityURL())).body;
    const response = await call('oa', 'POST', identityURL() + '/transfer', { versions, ownerId: 'owner', nextOwner: 'de' });
    assert.equal(response.status, 200);
    assert.deepEqual((await error()).recipients, ['de']);
    assert.deepEqual(await store.principalGrantFor(ref), grant);
    assert.equal(await store.principalGrantFor({ ...ref, userId: 'de' }), null);
    for (const mismatch of [{ organizationId: 'org2' }, { projectId: w.prd.projectId }, { id: 'copy' }]) {
        assert.equal(await store.notificationTargetFor({ ...ref, ...mismatch }), null);
    }
    try {
        await pg.query('UPDATE users SET "organizationId" = $1 WHERE id = $2', ['org2', 'de']);
        assert.deepEqual((await error()).recipients, []);
        await pg.query('UPDATE users SET "organizationId" = $1, status = $2 WHERE id = $3', ['org1', 'disabled', 'de']);
        assert.deepEqual((await error()).recipients, []);
    } finally {
        await pg.query('UPDATE users SET "organizationId" = $1, status = $2 WHERE id = $3', ['org1', 'active', 'de']);
    }
    await pg.query('UPDATE project_solution_entities SET retired_at = NOW() WHERE project_id = $1', [ref.projectId]);
    assert.deepEqual((await error()).recipients, []);
    assert.deepEqual(bells.map(b => b.userId), ['owner', 'de']);
    assert.ok(!JSON.stringify(bells).toLowerCase().includes('private'));
});

test('handover requires direct edit rights across all stages and keeps service principals unchanged', async () => {
    assert.equal((await configure(grant)).status, 200);
    const transfer = versions => call('oa', 'POST', identityURL() + '/transfer', { versions, ownerId: 'owner', nextOwner: 'de' });
    const read = async () => (await call('oa', 'GET', identityURL())).body;
    const early = await read();
    assert.equal(early.canTransfer, false);
    assert.equal((await transfer(early.versions)).status, 409);
    assert.equal((await configure(grant, 1, 'prd')).status, 200);
    assert.equal((await transfer(early.versions)).status, 409);
    const { versions } = await read();
    assert.equal((await transfer(versions)).status, 409);
    for (const row of [w.uat, w.prd]) await projects.shareProject(row.projectId, 'user', 'de', 'editor');
    assert.deepEqual((await read()).controllers, [{ id: 'de', name: 'team-editor' }]);
    assert.equal((await transfer(versions)).status, 200);
    for (const row of [w.uat, w.prd]) {
        const after = await store.getStage(row.projectId);
        assert.equal(after.runAsUserId, 'stage-principal:' + row.projectId);
        assert.equal(after.identityControllerId, 'de');
    }
    for (const id of [w.dev.id, w.uat.projectId, w.prd.projectId]) {
        assert.equal((await projects.getProject(id)).ownerId, 'de');
    }
    assert.equal((await store.runAsStagesFor('owner')).some(s => s.solutionId === w.dev.id), false);
    assert.equal((await transfer(versions)).status, 409);
});
