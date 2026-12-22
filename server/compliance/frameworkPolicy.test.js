/**
 * frameworkPolicy — enabled × licensed per org. The store and the entitlement
 * resolver are doubles shaped like the real ones (a snapshot with `_sets`,
 * `registry.getCapability`, `snapshotHas`), so the lock reasons are computed
 * by the module under test and not by the fake.
 *
 * Run: node --test --test-force-exit server/compliance/frameworkPolicy.test.js
 */

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../testUtils/stubRequire');

// ── doubles ──────────────────────────────────────────────────────────────

// Per-org settings row, as complianceStore.getSettings returns it.
const settingsByOrg = new Map();
const saved = [];
const controlsByOrg = new Map();
const defaultControls = { enabled: true, choices: {}, draft_choices: {}, revision: '', scope_revision: null, scope_changed_at: null };
const fakeStore = {
    getControls: async (orgId) => controlsByOrg.get(orgId) || defaultControls,
    updateControls: async (orgId, actor, decide) => {
        const previous = await fakeStore.getControls(orgId);
        const change = decide(previous);
        if (!change) return previous;
        const revision = String(saved.length + 1);
        const next = {
            enabled: change.enabled, choices: change.choices, draft_choices: change.draftChoices, revision,
            scope_revision: change.scopeChanged ? revision : previous.scope_revision,
            scope_changed_at: change.scopeChanged ? new Date() : previous.scope_changed_at,
        };
        controlsByOrg.set(orgId, next);
        saved.push({ orgId, actor, change });
        return next;
    },
    getSettings: async (orgId) => settingsByOrg.get(orgId) || null,
    saveSettings: async (orgId, patch) => {
        saved.push({ orgId, patch });
        settingsByOrg.set(orgId, { ...(settingsByOrg.get(orgId) || {}), ...patch });
        return settingsByOrg.get(orgId);
    },
};

// Licence state: which capability ids are effective, which are merely in the
// plan ceiling, and which the registry knows at all.
const lic = { known: new Set(), effective: new Set(), ceiling: new Set(), tier: 'enterprise', degraded: false, resolves: 0 };
const grantsByOrg = new Map();
const fakeEnt = {
    registry: {
        getCapability: (id) => (lic.known.has(id) ? { id, kind: 'core', licenseFeature: id } : null),
    },
    snapshotHas: (snap, id) => snap._sets.effective.core.has(id),
    resolveEntitlements: async ({ orgId }) => {
        lic.resolves++;
        return {
            tier: lic.tier,
            degraded: lic.degraded,
            _sets: { ceiling: { core: new Set(lic.ceiling) }, effective: { core: new Set(grantsByOrg.get(orgId) ?? lic.effective) } },
            ceiling: { core: [...lic.ceiling] },
        };
    },
};

const emitted = [];
const fakeEvents = { emit: (name, payload) => emitted.push({ name, payload }) };

const restore = installResolveStub({
    '../stores/complianceStore': fakeStore,
    '../core/entitlements/entitlements': fakeEnt,
    './events': fakeEvents,
    './calendar': { invalidate() {} },
    '../core/entitlements/chatMonitoringFlag': { invalidate() {} },
    // requireCapability's tier lookup — keep the 403 body's `required` stable.
    '../license/middleware': { findRequiredTierForFeature: () => 'enterprise' },
});
const policy = require('./frameworkPolicy');
const frameworks = require('./frameworks');
after(restore);

const ALL_CAPS = frameworks.listBuiltin().map(f => f.capability).concat('compliance_hub_custom');

beforeEach(() => {
    settingsByOrg.clear();
    grantsByOrg.clear();
    controlsByOrg.clear();
    saved.length = 0;
    emitted.length = 0;
    lic.known = new Set(ALL_CAPS);
    lic.effective = new Set(['compliance_hub_gdpr', 'compliance_hub_aia', 'compliance_hub_iso27001', 'compliance_hub_nis2']);
    lic.ceiling = new Set([...lic.effective, 'compliance_hub_cra']);
    lic.tier = 'enterprise';
    lic.degraded = false;
    lic.resolves = 0;
    policy.invalidate();
});

const byId = (entries, id) => entries.find(e => e.id === id);

// ── resolve ──────────────────────────────────────────────────────────────

test('resolve: core frameworks are enabled regardless of settings; opt-in ones follow enabled_frameworks', async () => {
    settingsByOrg.set('o1', { enabled_frameworks: ['nis2'] });
    const entries = await policy.resolve('o1');
    assert.strictEqual(entries.length, frameworks.listBuiltin().length);
    for (const id of frameworks.CORE_IDS) {
        assert.strictEqual(byId(entries, id).enabled, true, `${id} is core`);
        assert.strictEqual(byId(entries, id).core, true);
    }
    assert.strictEqual(byId(entries, 'nis2').enabled, true);
    assert.strictEqual(byId(entries, 'cra').enabled, false);
    assert.strictEqual(byId(entries, 'dora').enabled, false);
});

test('resolve: lock reasons — null when effective, not_granted when in the ceiling, ceiling when outside the plan', async () => {
    const entries = await policy.resolve('o1');
    const nis2 = byId(entries, 'nis2');
    assert.strictEqual(nis2.locked, null);
    assert.strictEqual(nis2.lock, null);

    const cra = byId(entries, 'cra');
    assert.strictEqual(cra.locked, 'not_granted');
    assert.deepStrictEqual(cra.lock, { feature: 'compliance_hub_cra', required: 'enterprise', current: 'enterprise', upgrade_url: cra.lock.upgrade_url });

    const dora = byId(entries, 'dora');
    assert.strictEqual(dora.locked, 'ceiling');
    assert.strictEqual(dora.lock.feature, 'compliance_hub_dora');
    assert.match(dora.lock.upgrade_url, /^https?:\/\//);
});

test('resolve: a core framework is locked honestly when its capability is missing', async () => {
    lic.effective.delete('compliance_hub_iso27001');
    lic.ceiling.delete('compliance_hub_iso27001');
    const entries = await policy.resolve('o1');
    const iso = byId(entries, 'iso27001');
    assert.strictEqual(iso.enabled, true, 'still a core framework');
    assert.strictEqual(iso.locked, 'ceiling');
});

test('resolve: a capability no tier declares reads as ceiling', async () => {
    lic.known.delete('compliance_hub_machinery');
    const entries = await policy.resolve('o1');
    assert.strictEqual(byId(entries, 'machinery').locked, 'ceiling');
});

test('resolve: relevance defaults — gated frameworks unknown, others relevant; stored values win', async () => {
    settingsByOrg.set('o1', { framework_relevance: { dora: 'relevant', nis2: 'not_relevant', machinery: 'garbage' } });
    const entries = await policy.resolve('o1');
    assert.strictEqual(byId(entries, 'dora').relevance, 'relevant');
    assert.strictEqual(byId(entries, 'machinery').relevance, 'unknown', 'an invalid stored value falls back to unknown');
    assert.strictEqual(byId(entries, 'nis2').relevance, 'not_relevant');
    assert.strictEqual(byId(entries, 'gdpr').relevance, 'relevant');
});

test('resolve: tolerates a missing settings row and JSON-string columns', async () => {
    settingsByOrg.set('o2', { enabled_frameworks: '["cra","nis2"]', framework_relevance: '{"dora":"not_relevant"}' });
    const entries = await policy.resolve('o2');
    assert.strictEqual(byId(entries, 'nis2').enabled, true);
    assert.strictEqual(byId(entries, 'cra').enabled, true);
    assert.strictEqual(byId(entries, 'dora').relevance, 'not_relevant');

    const none = await policy.resolve('o-without-row');
    assert.strictEqual(byId(none, 'nis2').enabled, false);
});

test('resolve: a degraded licence answer throws instead of reading as "nothing licensed"', async () => {
    lic.degraded = true;
    await assert.rejects(() => policy.resolve('o1'), (e) => e instanceof policy.EntitlementsUnavailableError && e.status === 503);
    // Never memoised: the next call asks again.
    lic.degraded = false;
    const entries = await policy.resolve('o1');
    assert.strictEqual(byId(entries, 'gdpr').locked, null);
});

// ── activeRegulations ────────────────────────────────────────────────────

test('activeRegulations: enabled AND unlocked, plus CUSTOM when the org holds the custom capability', async () => {
    settingsByOrg.set('o1', { enabled_frameworks: ['nis2', 'cra', 'dora'] });
    // nis2 effective → active; cra in ceiling only → locked; dora outside → locked.
    let active = await policy.activeRegulations('o1');
    assert.deepStrictEqual([...active].sort(), ['AIA', 'GDPR', 'ISO27001', 'NIS2']);

    lic.effective.add('compliance_hub_custom');
    policy.invalidate('o1');
    active = await policy.activeRegulations('o1');
    assert.ok(active.has('CUSTOM'));
});

test('activeRegulations: an enabled framework that lost its licence drops out', async () => {
    settingsByOrg.set('o1', { enabled_frameworks: ['nis2'] });
    assert.ok((await policy.activeRegulations('o1')).has('NIS2'));
    lic.effective.delete('compliance_hub_nis2');
    policy.invalidate('o1');
    assert.ok(!(await policy.activeRegulations('o1')).has('NIS2'));
});

test('the next job sees a licence change even without local invalidation', async () => {
    assert.equal(await policy.isHubActive('o1'), true);
    lic.effective.delete('compliance_hub_gdpr');
    assert.equal(await policy.isHubActive('o1'), false);
    assert.deepEqual([...(await policy.activeRegulations('o1'))], []);
    lic.effective.add('compliance_hub_gdpr');
    assert.equal(await policy.isHubActive('o1'), true);
});

test('settings from another process are visible without local invalidation', async () => {
    assert.strictEqual(byId(await policy.resolve('o1'), 'nis2').enabled, false);
    settingsByOrg.set('o1', { enabled_frameworks: ['nis2'] });
    assert.strictEqual(byId(await policy.resolve('o1'), 'nis2').enabled, true);
});

test('each request verifies both the organisation and the caller', async () => {
    const req = { session: { user: { id: 'u1' } } };
    await policy.resolve('o1', { req });
    await policy.resolve('o1', { req });
    assert.strictEqual(lic.resolves, 4);
});

// ── setEnabled ───────────────────────────────────────────────────────────

test('setEnabled: enabling an unlocked framework persists the selected framework, busts the memo and emits', async () => {
    const entry = await policy.setEnabled('o1', 'nis2', true, 'admin-1');
    assert.strictEqual(entry.id, 'nis2');
    assert.strictEqual(entry.enabled, true);
    assert.deepStrictEqual(saved[0].change.choices, { nis2: true });
    assert.strictEqual(emitted.length, 1);
    assert.strictEqual(emitted[0].name, policy.POLICY_EVENTS.FRAMEWORK_ENABLED);
    assert.strictEqual(emitted[0].payload.orgId, 'o1');
    assert.strictEqual(emitted[0].payload.frameworkId, 'nis2');
    assert.strictEqual(emitted[0].payload.regulation, 'NIS2');
    assert.strictEqual(emitted[0].payload.actorId, 'admin-1');
    // Visible right away — no stale memo.
    assert.ok((await policy.activeRegulations('o1')).has('NIS2'));
});

test('setEnabled: disabling persists and emits; a no-op does not write or emit', async () => {
    settingsByOrg.set('o1', { enabled_frameworks: ['nis2', 'cra'] });
    const entry = await policy.setEnabled('o1', 'nis2', false, 'admin-1');
    assert.strictEqual(entry.enabled, false);
    assert.deepStrictEqual(saved.at(-1).change.choices, { nis2: false });
    assert.equal(byId(await policy.resolve('o1'), 'cra').enabled, true);
    assert.strictEqual(emitted.at(-1).name, policy.POLICY_EVENTS.FRAMEWORK_DISABLED);

    emitted.length = 0;
    await policy.setEnabled('o1', 'nis2', false, 'admin-1');
    assert.strictEqual(emitted.length, 0, 'disabling an already-disabled framework is not an event');
});

test('setEnabled: a core framework cannot be disabled; enabling it is a no-op', async () => {
    for (const id of frameworks.CORE_IDS) {
        await assert.rejects(() => policy.setEnabled('o1', id, false, 'a'), (e) => e instanceof policy.FrameworkCoreError && e.status === 400 && e.body.error === 'framework_core');
    }
    const entry = await policy.setEnabled('o1', 'gdpr', true, 'a');
    assert.strictEqual(entry.enabled, true);
    assert.strictEqual(saved.length, 0, 'nothing written for a core framework');
});

test('setEnabled: enabling a locked framework throws with the requireCapability 403 body', async () => {
    // cra: in ceiling, not granted → feature_disabled
    await assert.rejects(() => policy.setEnabled('o1', 'cra', true, 'a'), (e) => {
        assert.ok(e instanceof policy.FrameworkLockedError);
        assert.strictEqual(e.status, 403);
        assert.strictEqual(e.reason, 'not_granted');
        assert.deepStrictEqual(e.body, { error: 'feature_disabled', feature: 'compliance_hub_cra' });
        return true;
    });
    // dora: outside the plan → feature_locked with the upgrade CTA
    await assert.rejects(() => policy.setEnabled('o1', 'dora', true, 'a'), (e) => {
        assert.strictEqual(e.reason, 'ceiling');
        assert.strictEqual(e.body.error, 'feature_locked');
        assert.strictEqual(e.body.feature, 'compliance_hub_dora');
        assert.strictEqual(e.body.required, 'enterprise');
        assert.strictEqual(e.body.current, 'enterprise');
        assert.ok(e.body.upgrade_url);
        return true;
    });
    assert.strictEqual(saved.length, 0);
    assert.strictEqual(emitted.length, 0);
});

test('setEnabled: disabling a locked framework is allowed (an org may switch off what it can no longer use)', async () => {
    settingsByOrg.set('o1', { enabled_frameworks: ['dora'] });
    const entry = await policy.setEnabled('o1', 'dora', false, 'a');
    assert.strictEqual(entry.enabled, false);
    assert.deepStrictEqual(saved.at(-1).change.choices, { dora: false });
});

test('setEnabled: unknown framework id → UnknownFrameworkError (custom ids are not toggled here)', async () => {
    await assert.rejects(() => policy.setEnabled('o1', 'gdpr2', true, 'a'), (e) => e instanceof policy.UnknownFrameworkError && e.status === 400);
    await assert.rejects(() => policy.setEnabled('o1', 'custom:abc', true, 'a'), policy.UnknownFrameworkError);
});

// ── setRelevance ─────────────────────────────────────────────────────────

test('setRelevance: roundtrip through the settings row with who/when/why', async () => {
    lic.effective.add('compliance_hub_dora');
    lic.effective.add('compliance_hub_machinery');
    controlsByOrg.set('o1', { ...defaultControls, enabled: false });
    const entry = await policy.setRelevance('o1', 'dora', 'not_relevant', 'admin-1', 'No financial customers');
    assert.strictEqual(entry.relevance, 'not_relevant');
    const row = settingsByOrg.get('o1').framework_relevance;
    assert.strictEqual(row.dora, 'not_relevant');
    assert.strictEqual(row.meta.dora.set_by, 'admin-1');
    assert.strictEqual(row.meta.dora.note, 'No financial customers');
    assert.ok(Date.parse(row.meta.dora.set_at) > 0);
    assert.strictEqual(emitted.at(-1).name, policy.POLICY_EVENTS.FRAMEWORK_RELEVANCE_CHANGED);
    assert.strictEqual(emitted.at(-1).payload.relevance, 'not_relevant');

    // Read back through resolve (memo was busted).
    assert.strictEqual(byId(await policy.resolve('o1'), 'dora').relevance, 'not_relevant');

    // Flip back; the other keys survive.
    await policy.setRelevance('o1', 'machinery', 'relevant', 'admin-2');
    const row2 = settingsByOrg.get('o1').framework_relevance;
    assert.strictEqual(row2.dora, 'not_relevant');
    assert.strictEqual(row2.machinery, 'relevant');
    assert.strictEqual(row2.meta.dora.set_by, 'admin-1');
    assert.strictEqual(row2.meta.machinery.set_by, 'admin-2');
});

test('setRelevance: a locked framework cannot acquire a relevance attestation', async () => {
    await assert.rejects(() => policy.setRelevance('o1', 'cra', 'relevant', 'a'), e => e.status === 403 && e.reason === 'not_granted');
    assert.equal(saved.length, 0);
    assert.equal(emitted.length, 0);
});

test('controls identify only the licensed host policy organisation, even while checks are paused', async t => {
    const before = process.env.SECURITY_TXT_POLICY_ORG_ID;
    process.env.SECURITY_TXT_POLICY_ORG_ID = 'o1';
    t.after(() => {
        if (before === undefined) delete process.env.SECURITY_TXT_POLICY_ORG_ID;
        else process.env.SECURITY_TXT_POLICY_ORG_ID = before;
    });
    controlsByOrg.set('o1', { ...defaultControls, enabled: false });
    assert.equal((await policy.getControls('o1', null, true)).canPublishSecurityTxt, false);
    lic.effective.add('compliance_hub_cra');
    assert.equal((await policy.getControls('o1', null, true)).canPublishSecurityTxt, true);
    assert.equal((await policy.getControls('o2', null, true)).canPublishSecurityTxt, false);
});

test('setRelevance: rejects an unknown value or framework', async () => {
    await assert.rejects(() => policy.setRelevance('o1', 'dora', 'maybe', 'a'), (e) => e instanceof policy.InvalidRelevanceError && e.status === 400);
    await assert.rejects(() => policy.setRelevance('o1', 'nope', 'relevant', 'a'), policy.UnknownFrameworkError);
    assert.strictEqual(saved.length, 0);
});

test('the hub is required even if ISO, AI Act and custom capabilities are still granted', async () => {
    const remaining = new Set(lic.effective);
    remaining.delete('compliance_hub_gdpr');
    remaining.add('compliance_hub_custom');
    grantsByOrg.set('org-off', remaining);
    assert.strictEqual(await policy.isHubActive('org-off'), false);
    assert.deepStrictEqual([...await policy.activeRegulations('org-off')], []);
    assert.ok((await policy.resolve('org-off')).every(fw => !fw.active));
    assert.strictEqual(await policy.isHubActive('org-on'), true);
    assert.strictEqual(await policy.isHubActive('org-off'), false);
});

test('concurrent events share one pending resolution per org and retry after an outage', async () => {
    lic.degraded = true;
    const events = await Promise.allSettled(Array.from({ length: 10 }, () => policy.isHubActive('o1')));
    assert.ok(events.every(e => e.status === 'rejected' && e.reason.code === 'entitlement_unavailable'));
    assert.strictEqual(lic.resolves, 1);
    lic.degraded = false;
    await Promise.all([policy.isHubActive('o1'), policy.activeRegulations('o1'), policy.resolve('o1')]);
    assert.strictEqual(lic.resolves, 2);
});

test('controls reject replay and a changed entitlement snapshot without unpausing', async () => {
    const initial = await policy.getControls('o1', null, true);
    const paused = await policy.updateControls('o1', null, { revision: initial.revision, enabled: false }, 'admin');
    assert.equal(paused.enabled, false);
    assert.equal(await policy.isHubActive('o1'), false);
    assert.deepStrictEqual([...await policy.activeRegulations('o1')], []);
    assert.ok((await policy.licensedRegulations('o1')).has('GDPR'));
    const draft = await policy.updateControls('o1', null, {
        revision: paused.revision, enabled: false, frameworks: { gdpr: false, nis2: true },
    }, 'admin');
    assert.equal(draft.enabled, false);
    assert.equal(byId(draft.frameworks, 'nis2').enabled, true);
    assert.equal(byId(draft.frameworks, 'nis2').active, false);
    assert.equal(draft.scopeChangedAt, paused.scopeChangedAt);
    await assert.rejects(() => policy.updateControls('o1', null, {
        revision: paused.revision, enabled: true,
    }, 'admin'), { status: 409 });

    lic.effective.delete('compliance_hub_nis2');
    await assert.rejects(() => policy.updateControls('o1', null, {
        revision: draft.revision, enabled: true,
    }, 'admin'), { status: 409 });
    const expired = await policy.getControls('o1', null, true);
    const resumed = await policy.updateControls('o1', null, { revision: expired.revision, enabled: true }, 'admin');
    assert.equal(resumed.enabled, true);
    assert.equal(byId(resumed.frameworks, 'nis2').enabled, false);
    assert.equal(byId(resumed.frameworks, 'gdpr').enabled, false);
    assert.equal(byId(resumed.frameworks, 'aia').active, true);
    lic.effective.add('compliance_hub_nis2');
    const regained = await policy.getControls('o1', null, true);
    assert.equal(byId(regained.frameworks, 'nis2').draftEnabled, true);
    assert.equal(byId(regained.frameworks, 'nis2').active, false);
    assert.equal((await policy.getControls('o2', null, true)).enabled, true);
});
