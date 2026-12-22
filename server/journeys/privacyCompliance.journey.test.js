'use strict';

/**
 * Organisation policy through the same sign-in and gates as the Hub. Compare
 * an Enterprise administrator with a delegated reader, a member, a platform
 * operator and the administrator of an unrelated Community organisation.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openWorld } = require('./journeyWorld.testkit');

const PRIMARY = 'org-policy-a';
const OTHER = 'org-policy-b';
const LIMITED = 'org-policy-c';
const CONTROLS = '/api/compliance/controls';
const SETTINGS = '/api/compliance/settings';
const SHIELD = '/api/org-privacy-shield/' + PRIMARY;
const PW = 'Test-only!' + require('node:crypto').randomUUID();

/** @type {Awaited<ReturnType<typeof openWorld>>} */
let world;

before(async () => {
    world = await openWorld({ mounts: ['auth', 'compliance', 'orgShield', 'dsr'] });
    await world.seedOrg({ id: PRIMARY, name: 'Meridian', tier: 'enterprise' });
    // A plan with a single add-on and no paid tier. A null beta list grants
    // all compound betas, so the empty list here is intentional.
    const cedar = await world.seedOrg({ id: OTHER, name: 'Cedar', features: ['pii_tokenize'], tier: null });
    const users = require('../stores/userStore');
    await users.updatePlan(cedar.planId, { allowed_beta_features: [] });
    const willow = await world.seedOrg({ id: LIMITED, name: 'Willow', features: ['compliance_hub_aia'], tier: null });
    await users.updatePlan(willow.planId, { allowed_beta_features: ['compliance_hub_gdpr'] });
    for (const [id, orgRole, organizationId] of [
        ['policy-admin', 'org_admin', PRIMARY],
        ['policy-peer', 'org_admin', PRIMARY],
        ['policy-dpo', 'dpo', PRIMARY],
        ['policy-member', 'member', PRIMARY],
        ['policy-delegate', 'member', PRIMARY],
        ['policy-neighbour', 'org_admin', OTHER],
        ['policy-shared', 'org_admin', OTHER],
        ['policy-limited', 'org_admin', LIMITED],
    ]) {
        await world.seedUser({ id, orgRole, organizationId, password: PW });
    }
    await world.seedUser({ id: 'policy-operator', password: PW, role: 'admin' });
    await users.createGroup({ id: 'policy-other-membership', name: 'Other group', organizationId: PRIMARY, permissions: [] });
    await users.updateUser('policy-shared', { groups: ['policy-other-membership'] });
    await users.updateUser('policy-limited', { groups: ['policy-other-membership'] });
    await users.createGroup({ id: 'foreign-policy', name: 'Cedar reviewer', organizationId: OTHER, permissions: ['admin_compliance'] });
    await users.updateUser('policy-delegate', { groups: ['foreign-policy'] });
}, { timeout: 120_000 });

after(() => world?.close());

async function request(actor, method, url, body, status = 200) {
    const result = await actor.call(method, url, { body });
    assert.equal(result.status, status, [actor.id, method, url, result.status, result.body?.error].join(' '));
    return result.body;
}

test('management belongs to the home admin while the products retain separate licences and permissions', async () => {
    const admin = await world.login('policy-admin', PW);
    const member = await world.login('policy-member', PW);
    const neighbour = await world.login('policy-neighbour', PW);
    const dpo = await world.login('policy-dpo', PW);
    const operator = await world.login('policy-operator', PW);
    const controls = await request(admin, 'GET', CONTROLS);
    assert.equal(controls.canManage, true);
    assert.equal(controls.organizationId, PRIMARY);
    assert.equal((await request(dpo, 'GET', CONTROLS)).canManage, false);
    await request(dpo, 'PUT', CONTROLS, { revision: controls.revision, enabled: false }, 403);
    await request(member, 'GET', CONTROLS, undefined, 403);
    await request(neighbour, 'GET', CONTROLS, undefined, 403);
    await request(admin, 'GET', CONTROLS + '?orgId=' + OTHER, undefined, 400);
    await request(neighbour, 'GET', SHIELD, undefined, 403);
    const policy = await request(admin, 'GET', SHIELD);
    assert.ok(policy.revision);
    assert.equal(policy.enabled, false);
    assert.equal((await request(operator, 'GET', SHIELD)).revision, policy.revision);
    for (const other of [member, dpo, neighbour]) {
        await request(other, 'PUT', SHIELD, { enabled: true, revision: policy.revision }, 403);
    }
    const access = await request(admin, 'GET', '/auth/my-entitlements');
    assert.equal(access.privacyShieldManageOrgId, PRIMARY);
    assert.ok(access.effective.beta.includes('compliance_hub_gdpr'));
    assert.equal(access.privacyShieldOrgId, null);
    assert.equal((await request(member, 'GET', '/auth/my-entitlements')).privacyShieldManageOrgId, null);
    const community = await request(neighbour, 'GET', '/api/org-privacy-shield/' + OTHER);
    assert.equal(community.capabilities.custom_data_types, false);
    assert.equal(community.capabilities.web_search_guard, false);
    assert.equal(community.enabled, false);
    assert.equal(community.capabilities.pii_tokenize, true, 'explicit plan add-on without an Enterprise tier');
    assert.ok(community.revision);
});

test('membership in a second organisation cannot add Compliance to the home menu or expose its controls', async () => {
    const shared = await world.login('policy-shared', PW);
    const menu = await request(shared, 'GET', '/auth/my-entitlements');
    assert.equal(menu.privacyShieldManageOrgId, OTHER);
    assert.ok(!menu.effective.beta.includes('compliance_hub_gdpr'));
    assert.ok(!menu.effective.core.includes('compliance_hub_aia'));
    await request(shared, 'GET', CONTROLS, undefined, 403);
    await request(shared, 'GET', SETTINGS, undefined, 403);
    // Even an admin elsewhere gets the same minimal response as any other
    // member here, with no draft, revision, capabilities or editor access.
    assert.deepEqual(await request(shared, 'GET', SHIELD), { enabled: false });
    await request(shared, 'GET', SHIELD + '/effective', undefined, 403);
    await request(shared, 'PUT', SHIELD, { enabled: true }, 403);
});

test('a permission at a second organisation cannot grant access to home settings or block employee acknowledgements', async () => {
    const delegate = await world.login('policy-delegate', PW);
    const { hasPermissionInOrg } = require('../auth/permissions');
    assert.equal(await hasPermissionInOrg('policy-delegate', 'admin_compliance', OTHER), true);
    assert.equal(await hasPermissionInOrg('policy-delegate', 'admin_compliance', PRIMARY), false);
    await request(delegate, 'GET', CONTROLS, undefined, 403);
    await request(delegate, 'GET', SETTINGS, undefined, 403);
    await request(delegate, 'PUT', SETTINGS, { dpo_name: 'Outside reviewer' }, 403);
    await request(delegate, 'GET', '/api/compliance/incidents', undefined, 403);
    await request(delegate, 'GET', '/api/compliance/iso/docs', undefined, 403);
    const published = await request(delegate, 'GET', '/api/compliance/iso/docs/published/me');
    assert.ok(Array.isArray(published));
    await request(delegate, 'GET', '/api/compliance/iso/docs/published/not-published/body', undefined, 404);
    await request(delegate, 'POST', '/api/compliance/iso/docs/not-published/acknowledge', {}, 404);
});

test('pausing checks preserves registers and drafts, and resuming applies only the chosen framework change', async () => {
    const admin = await world.login('policy-admin', PW);
    const peer = await world.login('policy-peer', PW);
    const original = await request(admin, 'GET', CONTROLS);
    assert.equal(original.enabled, true);
    const pause = { enabled: false, revision: original.revision };
    const off = await request(admin, 'PUT', CONTROLS, pause);
    assert.equal(off.enabled, false);
    assert.equal(off.frameworks.some(f => f.active), false);
    await request(peer, 'PUT', CONTROLS, pause, 409);
    const draft = await request(admin, 'PUT', CONTROLS, {
        enabled: false, revision: off.revision, frameworks: { gdpr: false },
    });
    const gdpr = draft.frameworks.find(f => f.id === 'gdpr');
    assert.equal(gdpr.enabled, false);
    assert.equal(gdpr.savedEnabled, true);
    assert.equal((await request(peer, 'GET', CONTROLS)).revision, draft.revision);
    const policy = require('../compliance/frameworkPolicy');
    assert.equal((await policy.activeRegulations(PRIMARY)).size, 0);
    assert.ok((await policy.licensedRegulations(PRIMARY)).has('GDPR'));
    await request(admin, 'GET', '/api/compliance/incidents');
    const on = await request(admin, 'PUT', CONTROLS, { enabled: true, revision: draft.revision });
    assert.equal(on.enabled, true);
    assert.equal(on.frameworks.find(f => f.id === 'gdpr').active, false);
    assert.ok(on.frameworks.some(f => f.active));
    const active = await policy.activeRegulations(PRIMARY);
    assert.equal(active.has('GDPR'), false);
    assert.ok(active.size > 0);
    await request(admin, 'PUT', CONTROLS, { enabled: true, revision: on.revision, frameworks: { gdpr: true } });
});

test('the published Shield ignores drafts and a second editor cannot silently replace them', async () => {
    const admin = await world.login('policy-admin', PW);
    const peer = await world.login('policy-peer', PW);
    const member = await world.login('policy-member', PW);
    const before = await request(admin, 'GET', SHIELD);
    const { resolveOrgShield } = require('../core/privacy/orgShield');
    const save = async fields => (await request(admin, 'PUT', SHIELD, fields)).config;
    const initial = await save({ enabled: true, revision: before.revision, piiDetectionCategories: ['email'], piiDetectionAction: 'block' });
    assert.equal(initial.enabled, true);
    assert.deepEqual((await resolveOrgShield(PRIMARY)).piiDetectionCategories, ['Email']);
    assert.equal((await resolveOrgShield(PRIMARY)).privacyAction, 'block');
    const off = await save({ enabled: false, revision: initial.revision });
    const draft = await save({ enabled: false, revision: off.revision, piiDetectionCategories: ['Person'] });
    assert.ok(draft.hasDraft);
    assert.equal(await resolveOrgShield(PRIMARY), null);
    assert.deepEqual(await request(member, 'GET', SHIELD), { enabled: false });
    await request(peer, 'PUT', SHIELD, { enabled: true, revision: off.revision }, 409);
    const again = await request(peer, 'GET', SHIELD);
    assert.equal(again.revision, draft.revision);
    assert.deepEqual(again.piiDetectionCategories, ['Person']);
    const discard = await save({ enabled: false, revision: draft.revision, discardDraft: true });
    assert.equal(discard.hasDraft, false);
    assert.deepEqual(discard.piiDetectionCategories, ['Email']);
    const ready = await save({ enabled: false, revision: discard.revision, piiDetectionCategories: ['Person'] });
    const active = await save({ enabled: true, revision: ready.revision });
    assert.equal(active.hasDraft, false);
    assert.deepEqual((await resolveOrgShield(PRIMARY)).piiDetectionCategories, ['Person']);
    assert.equal((await resolveOrgShield(PRIMARY)).privacyAction, 'block', 'resuming must not replace a block with an interactive prompt');
    assert.equal((await request(admin, 'GET', '/auth/my-entitlements')).privacyShieldOrgId, PRIMARY);
    assert.equal(await resolveOrgShield(OTHER), null);
});

test('two administrators saving the same revision cannot both publish a different policy', async () => {
    const editors = await Promise.all(['policy-admin', 'policy-peer'].map(id => world.login(id, PW)));
    for (const path of [CONTROLS, SHIELD]) {
        const original = await request(editors[0], 'GET', path);
        const changes = path === CONTROLS
            ? [{ frameworks: { gdpr: false } }, { frameworks: { aia: false } }]
            : [{ piiDetectionCategories: ['Email'] }, { piiDetectionCategories: ['PhoneNumber'] }];
        const replies = await Promise.all(editors.map((editor, index) => editor.call('PUT', path, {
            body: { enabled: true, revision: original.revision, ...changes[index] },
        })));
        assert.deepEqual(replies.map(result => result.status).sort(), [200, 409], path);
        const winner = replies.findIndex(result => result.status === 200);
        const saved = await request(editors[1 - winner], 'GET', path);
        const published = replies[winner].body;
        assert.equal(saved.revision, (published.config ?? published).revision);
        if (path === SHIELD) {
            assert.deepEqual(saved.piiDetectionCategories, changes[winner].piiDetectionCategories);
        } else {
            const off = saved.frameworks.filter(f => ['gdpr', 'aia'].includes(f.id) && !f.enabled);
            assert.deepEqual(off.map(f => f.id), Object.keys(changes[winner].frameworks));
            await request(editors[0], 'PUT', path, { enabled: true, revision: saved.revision, frameworks: { gdpr: true, aia: true } });
        }
    }
});

test('a retention period is not consent to start deletion', async () => {
    const admin = await world.login('policy-admin', PW);
    const dpo = await world.login('policy-dpo', PW);
    await request(admin, 'PUT', SETTINGS, { default_retention_days: 91 });
    const enabled = async () => (await request(admin, 'GET', SETTINGS)).memory_retention_enabled;
    assert.ok(!await enabled());
    await request(admin, 'PUT', SETTINGS, { memory_retention_enabled: true }, 400);
    await request(admin, 'PUT', SETTINGS, { memory_retention_enabled: true, confirm_memory_retention: true }, 400);
    const action = { memory_retention_enabled: true, confirm_memory_retention: true, default_retention_days: 91 };
    await request(dpo, 'PUT', SETTINGS, action, 403);
    await request(admin, 'PUT', SETTINGS, action);
    assert.equal(await enabled(), true);
    await request(admin, 'PUT', SETTINGS, { default_retention_days: 74 }, 400);
    await request(admin, 'PUT', SETTINGS, { ...action, default_retention_days: 59 }, 400);
    await request(admin, 'PUT', SETTINGS, { memory_retention_enabled: false });
    assert.equal(await enabled(), false);
});

test('a licence change leaves a prepared framework dormant until an administrator publishes it', async () => {
    const admin = await world.login('policy-limited', PW);
    const store = require('../stores/userStore');
    const { plan_id: planId } = await store.getOrgSubscription(LIMITED);
    const field = (state, id) => state.frameworks.find(f => f.id === id);
    const original = await request(admin, 'GET', CONTROLS);
    assert.ok(field(original, 'gdpr').active);
    assert.ok(field(original, 'aia').active);
    assert.equal(field(original, 'iso27001').locked, 'ceiling');
    await request(admin, 'PUT', CONTROLS, { revision: original.revision, enabled: true, frameworks: { iso27001: true } }, 403);
    const pause = await request(admin, 'PUT', CONTROLS, { revision: original.revision, enabled: false, frameworks: { aia: false } });
    assert.equal(field(pause, 'aia').draftEnabled, false);
    await store.updatePlan(planId, { allowed_features: [] });
    await request(admin, 'PUT', CONTROLS, { revision: pause.revision, enabled: true }, 409);
    const locked = await request(admin, 'GET', CONTROLS);
    assert.equal(field(locked, 'aia').locked, 'ceiling');
    assert.equal(field(locked, 'aia').draftEnabled, undefined);
    await store.updatePlan(planId, { allowed_features: ['compliance_hub_aia'] });
    const restored = await request(admin, 'GET', CONTROLS);
    assert.equal(restored.enabled, false);
    assert.equal(field(restored, 'aia').savedEnabled, true);
    assert.equal(field(restored, 'aia').draftEnabled, false);
    const active = await request(admin, 'PUT', CONTROLS, { revision: restored.revision, enabled: true });
    assert.ok(field(active, 'gdpr').active);
    assert.equal(field(active, 'aia').active, false);
    assert.equal(field(active, 'aia').draftEnabled, undefined);
});

test('a member’s personal licence cannot expand organisation controls or scheduled checks', async () => {
    const admin = await world.login('policy-limited', PW);
    const store = require('../stores/userStore');
    const licences = require('../license/store');
    const policy = require('../compliance/frameworkPolicy');
    const { plan_id: planId } = await store.getOrgSubscription(LIMITED);
    const licenseId = 'willow-personal';
    await world.seedUser({ id: 'willow-member', orgRole: 'member', organizationId: LIMITED, password: PW });
    await licences.upsertLicense({
        licenseId, userId: 'willow-member', scope: 'consumer', tier: 'enterprise',
        rawToken: 'personal-licence-fixture', issuer: 'fixture', issuedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
    });
    try {
        await store.updatePlan(planId, { allowed_features: [] });
        assert.equal(await require('../license').getBestTierForOrgs([LIMITED]), 'enterprise');
        const controls = await request(admin, 'GET', CONTROLS);
        assert.equal(controls.frameworks.find(f => f.id === 'iso27001').locked, 'ceiling');
        assert.deepEqual(controls.frameworks.filter(f => f.active).map(f => f.id), ['gdpr']);
        assert.deepEqual([...await policy.activeRegulations(LIMITED)], ['GDPR']);
        assert.deepEqual([...await policy.licensedRegulations(LIMITED)], ['GDPR']);
        const menu = await request(admin, 'GET', '/auth/my-entitlements');
        assert.ok(!menu.effective.core.includes('compliance_hub_iso27001'));
        const entitlement = require('../core/entitlements/entitlements');
        assert.equal(await entitlement.hasCapability('compliance_hub_iso27001', { orgId: LIMITED, orgLicenceOnly: true }), false);
        await request(admin, 'GET', '/api/compliance/iso/risks', undefined, 403);
    } finally {
        await licences.deactivateLicense(licenseId, 'policy-limited');
        await store.updatePlan(planId, { allowed_features: ['compliance_hub_aia'] });
    }
});

test('framework licences apply to direct settings, setup, assessment and export requests in the same session', async () => {
    const admin = await world.login('policy-limited', PW);
    const store = require('../stores/userStore');
    const { plan_id: planId } = await store.getOrgSubscription(LIMITED);
    const original = await request(admin, 'GET', CONTROLS);
    assert.equal(original.canPublishSecurityTxt, false);
    for (const resource of ['iso/soa.pdf', 'iso/evidence-bundle.zip', 'iso/connectors', 'iso/risks']) {
        const denied = await request(admin, 'GET', '/api/compliance/' + resource, undefined, 403);
        assert.equal(denied.error, 'feature_locked', resource);
    }
    // The second membership includes Enterprise features. The home plan has none of these.
    for (const resource of ['custom/frameworks', 'machinery/detections', 'portability']) {
        await request(admin, 'GET', '/api/compliance/' + resource, undefined, 403);
    }
    const footer = 'This example was created using AI';
    await request(admin, 'PUT', SETTINGS, { ai_content_marking_footer: footer });
    try {
        await store.updatePlan(planId, { allowed_features: [] });
        const general = await request(admin, 'PUT', SETTINGS, { dpo_name: 'Willow DPO' });
        assert.equal(general.dpo_name, 'Willow DPO');
        assert.equal(Object.hasOwn(general, 'ai_content_marking_footer'), false);
        assert.equal(Object.hasOwn(general, 'security_txt_policy_enabled'), false);
        const invalid = { ai_content_marking_enabled: true, dpo_name: 'Mixed update' };
        for (const [method, url] of [['PUT', SETTINGS], ['POST', SETTINGS + '/onboarded']]) {
            assert.equal((await request(admin, method, url, invalid, 403)).error, 'feature_locked');
        }
        await request(admin, 'GET', '/api/compliance/ai-act/assessments', undefined, 403);
        assert.equal((await request(admin, 'GET', SETTINGS)).dpo_name, 'Willow DPO');
    } finally {
        await store.updatePlan(planId, { allowed_features: ['compliance_hub_aia'] });
    }
    const restored = await request(admin, 'GET', SETTINGS);
    assert.equal(restored.ai_content_marking_footer, footer);
    assert.equal(restored.dpo_name, 'Willow DPO');
});

test('a stale editor cannot keep paid options after the subscription stops', async () => {
    const admin = await world.login('policy-admin', PW);
    const store = require('../stores/userStore');
    const before = await request(admin, 'GET', CONTROLS);
    const { revision, capabilities } = await request(admin, 'GET', SHIELD);
    assert.ok(capabilities.web_search_guard);
    try {
        const matrix = {};
        for (const status of ['past_due', 'cancelled', 'paused', 'incomplete']) {
            assert.equal(await store.setOrgSubscription(PRIMARY, { status }), true);
            const now = await request(admin, 'GET', SHIELD);
            const controls = await admin.call('GET', CONTROLS);
            const menu = await request(admin, 'GET', '/auth/my-entitlements');
            assert.ok(!menu.effective.beta.includes('compliance_hub_gdpr'), status);
            const change = await admin.call('PUT', CONTROLS, { body: { revision: before.revision, enabled: false } });
            const settings = await admin.call('GET', SETTINGS);
            const hub = require('../compliance/frameworkPolicy');
            matrix[status] = {
                external: now.capabilities.web_search_guard, controls: controls.status,
                update: change.status, settings: settings.status, scheduled: await hub.isHubActive(PRIMARY),
            };
        }
        const refused = { external: false, controls: 403, update: 403, settings: 403, scheduled: false };
        assert.deepEqual(matrix, { past_due: refused, cancelled: refused, paused: refused, incomplete: refused });
        const updated = await admin.call('PUT', SHIELD, { body: { enabled: true, revision, webSearchGuardEnabled: true } });
        assert.equal(updated.status, 409);
        assert.equal(updated.body.code, 'controls_conflict');
    } finally {
        assert.equal(await store.setOrgSubscription(PRIMARY, { status: 'active' }), true);
    }
});
