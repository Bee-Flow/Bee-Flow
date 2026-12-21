'use strict';

/** One local audience from the editor's check through the locked publication in PGlite. */
process.env.STUDIO_APP_ENGINE = 'pg';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { close, query } = require('../../testUtils/pglitePool').usePglitePool();
const { serve } = require('../../testUtils/routeHarness');
const { makeGoLiveRouter } = require('./goLive.mts');
const gate = require('../../appStudio/goLive/gate.mts');
const second = require('../../appStudio/goLive/secondPerson.mts');
const { appBuilderIds } = require('../../appStudio/appBuilderRole.mts');
const { canonicalizeAppDefinition } = require('../../appStudio/canonicalize');
const { setAppAudience } = require('../../appStudio/appAudience');
const { sampleDef } = require('../../appStudio/goLive/goLive.testkit');
const { saveOrgMinimum } = require('../../appStudio/goLive/policy.mts');

const owner = 'author';
const reviewer = 'reviewer';
const audience = ['target'];
const destination = 'selected';
const pass = (_req, _res, next) => next();
let users, apps, api, validateSharedGroupsForOrg;
const rounds = [];
const asked = [];
const gateDeps = () => ({
    ...gate.defaultGateDeps(),
    audit: async () => {},
    runningRound: async () => ({ running: false }),
    startRound: async request => { rounds.push(request); return { started: true, jobId: 'job' }; },
    askSecond: (app, actorId, input) => second.askSecondPerson(app, actorId, input, {
        createApproval: async row => { asked.push(row); return { id: 'decision' }; },
    }),
});

before(async () => {
    users = require('../../stores/userStore');
    await users.initDB();
    apps = require('../../stores/studioAppStore');
    await apps.initDB();
    await require('../../stores/studioAppDataStore').initDB();
    validateSharedGroupsForOrg = require('../../auth/permissions').validateSharedGroupsForOrg;
    await query(`INSERT INTO users (id, username, "organizationId", groups) VALUES
        ('author', 'Author', 'primary', '["members"]'), ('reviewer', 'Reviewer', 'selected', '[]')`);
    await query(`INSERT INTO groups (id, name, "organizationId") VALUES
        ('members', 'Members', 'selected'), ('target', 'Target', 'selected'), ('another', 'Another', 'outside')`);
    await query(`CREATE TABLE IF NOT EXISTS automation_approvals (
        id TEXT PRIMARY KEY, studio_app_id TEXT, source TEXT, step_id TEXT, context JSONB, status TEXT, owner_id TEXT,
        organization_id TEXT, requested_by TEXT, decided_by TEXT, is_test BOOLEAN, created_at TIMESTAMPTZ DEFAULT NOW()
    )`);
    await saveOrgMinimum(destination, 'block', owner);
    second.setAppBuilderResolver(app => appBuilderIds(app));
    api = serve('/apps', makeGoLiveRouter({
        requireAuth: pass, requireManageApps: pass, gateOwnedApp: pass, userOf: () => owner,
        getApp: id => apps.getStudioApp(id), canWrite: app => app.userId === owner,
        audience: { userStore: users, validateSharedGroupsForOrg },
        gate: () => ({
            previewGoLive: input => gate.previewGoLive(input, gateDeps()),
            requestFullRound: input => gate.requestFullRound(input, gateDeps()),
            askForSecondPerson: (input, keys) => gate.askForSecondPerson(input, keys, gateDeps()),
        }),
    }));
}, { timeout: 90_000 });

after(async () => { second.setAppBuilderResolver(null); await api?.close(); await close(); });

async function draft() {
    const app = await apps.createStudioApp({ userId: owner, name: 'Orders', definition: canonicalizeAppDefinition(sampleDef()).def });
    await query('INSERT INTO studio_app_builders(app_id, user_id) VALUES ($1,$2)', [app.id, reviewer]);
    return app;
}

const preview = (id, groups) => api.call('GET', `/apps/${id}/golive?sharedGroups=${encodeURIComponent(JSON.stringify(groups))}`);
const ask = (id, body) => api.call('POST', `/apps/${id}/golive/approval`, { body });

test('the selected organisation supplies the policy, reviewer, groups and test fingerprint for a first publication', async () => {
    const app = await draft();
    const initial = await preview(app.id, []);
    assert.equal(initial.body.policy.policy, 'warn');
    const checked = await preview(app.id, [...audience, ...audience]);
    const { fingerprint, missingAcks: keys } = checked.body;
    assert.equal(checked.body.policy.policy, 'block');
    assert.notEqual(fingerprint, initial.body.fingerprint);
    assert.ok(keys.length);
    const run = await api.call('POST', `/apps/${app.id}/golive/run`, { body: { sharedGroups: audience } });
    assert.equal(run.status, 202);
    assert.equal(run.body.fingerprint, fingerprint);
    assert.deepEqual(rounds.at(-1).scope, { organizationId: destination, sharedGroups: audience });
    const request = { fingerprint, keys, sharedGroups: audience };
    assert.equal((await ask(app.id, { ...request, sharedGroups: [] })).status, 409);
    assert.equal((await ask(app.id, { ...request, keys: Array(201).fill('a') })).status, 400);
    assert.equal((await ask(app.id, { ...request, keys: [...keys, 'outdated'] })).status, 409);
    assert.equal((await ask(app.id, request)).status, 201);
    const approval = asked.at(-1);
    assert.equal(approval.organizationId, destination);
    assert.deepEqual(approval.approvers, [{ userId: reviewer }]);
    assert.deepEqual(approval.context.keys, keys);
    await query(`INSERT INTO automation_approvals(id,studio_app_id,owner_id,organization_id,source,step_id,requested_by,decided_by,status,context)
        VALUES ('decision',$1,$2,$3,'app_golive','app.golive',$2,$4,'approved',$5)`,
    [app.id, owner, destination, reviewer, JSON.stringify(approval.context)]);
    assert.equal((await preview(app.id, audience)).body.outcome, 'pass');
    await commitChecks(app, fingerprint);
});

/** Mutate the membership after the verdict but before the writer starts its transaction. */
async function commitChecks(app, expectedFingerprint) {
    const publish = between => setAppAudience({
        app, actorId: owner, sharedGroups: audience, publishing: true, expectedFingerprint,
        validateDraft: async () => ({ ok: true, def: canonicalizeAppDefinition(app.definition).def }),
        goLiveGate: async (def, scope) => {
            const result = await gate.goLiveGate({ app, def, actorId: owner, ...scope, expectedFingerprint }, gateDeps());
            assert.equal(result.ok, true, JSON.stringify(result));
            await between?.();
            return result;
        },
        deps: {
            userStore: users, validateSharedGroupsForOrg, store: require('../../stores/studioApp/writers').writers,
            audit: { auditPublishChange: async () => {} },
        },
    });
    const changed = async (before, restore) => {
        const out = await publish(() => query(before));
        assert.equal(out.body?.code, 'golive.release_changed', JSON.stringify(out));
        assert.equal((await apps.getStudioApp(app.id)).isPublished, false);
        await query(restore);
    };
    await changed(`UPDATE users SET groups = '[]' WHERE id = 'author'`, `UPDATE users SET groups = '["members"]' WHERE id = 'author'`);
    await changed(`UPDATE groups SET "organizationId" = 'outside' WHERE id = 'target'`, `UPDATE groups SET "organizationId" = 'selected' WHERE id = 'target'`);
    await changed(`UPDATE users SET status = 'disabled' WHERE id = 'reviewer'`, `UPDATE users SET status = 'active' WHERE id = 'reviewer'`);
    await changed(`UPDATE studio_app_builders SET removed_at = NOW()`, `UPDATE studio_app_builders SET removed_at = NULL`);
    await changed(`UPDATE automation_approvals SET status = 'rejected'`, `UPDATE automation_approvals SET status = 'approved'`);
    await changed(`UPDATE automation_approvals SET context = context || '{"extra":true}'`, `UPDATE automation_approvals SET context = context - 'extra'`);
    assert.equal((await publish()).ok, true);
    const saved = await apps.getStudioApp(app.id);
    assert.equal(saved.organizationId, destination);
    assert.deepEqual(saved.sharedGroups, audience);
}

test('invalid or out-of-organisation groups do not start a check or trigger an approval', async () => {
    const app = await draft();
    const before = [rounds.length, asked.length];
    assert.equal((await preview(app.id, 'target')).status, 400);
    assert.equal((await preview(app.id, ['another'])).status, 403);
    const body = { sharedGroups: ['another'] };
    assert.equal((await api.call('POST', `/apps/${app.id}/golive/run`, { body })).status, 403);
    assert.equal((await ask(app.id, { ...body, keys: ['a'] })).status, 403);
    assert.deepEqual([rounds.length, asked.length], before);
});
