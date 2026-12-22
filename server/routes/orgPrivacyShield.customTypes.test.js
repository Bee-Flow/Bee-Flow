'use strict';
/**
 * The Privacy Shield document and "Your own data" over HTTP
 * (routes/orgPrivacyShield.js GET/PUT /:orgId).
 *
 *   - Enterprise: types validated per type (`typeErrors`), switches kept only
 *     for the org's own types, the mirror written to customSensitiveTerms, the
 *     test sets stored in their own encrypted row and never in the shield
 *     row, a forged `legacy` flag refused, the registry synced by the save;
 *   - Community: migrated types still shown, the one accepted change is
 *     removing them, anything else frozen with `clamped_fields`;
 *   - the licence that counts is the TARGET org's (the caller's own tier is
 *     never asked);
 *   - `customDataTests` only for org admins of an org with the feature.
 *
 * A real router behind a real app (testUtils/routeHarness.js); the database
 * is an in-memory `config` table behind the recorded pool.
 *
 * Run: cd server && node --test routes/orgPrivacyShield.customTypes.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
// Route and encryption are exercised against the recording database.
delete process.env.REDIS_URL;
process.env.MASTER_ENCRYPTION_KEY ??= 'ci-master-encryption-key-for-tests-only!!';
process.env.SESSION_SECRET ??= 'ci-session-secret-value-at-least-32-chars-long';

const h = require('../testUtils/routeHarness');

// ── an in-memory `config` table ─────────────────────────────────────────
const table = new Map();
h.recordDb((sql, params) => {
    if (/FROM users WHERE id/i.test(sql)) return { rows: [{ id: params[0], organizationId: 'org1' }] };
    if (/INSERT INTO config/i.test(sql)) { table.set(params[0], params[1]); return { rows: [], rowCount: 1 }; }
    if (/DELETE FROM config WHERE key = \$1/i.test(sql)) { const had = table.delete(params[0]); return { rows: [], rowCount: had ? 1 : 0 }; }
    if (/SELECT value FROM config WHERE key = \$1/i.test(sql)) {
        return table.has(params[0]) ? { rows: [{ value: table.get(params[0]) }] } : { rows: [] };
    }
    if (/SELECT key FROM config WHERE key LIKE/i.test(sql)) {
        const prefix = String(params[0]).replace(/%$/, '').replace(/\\([\\%_])/g, '$1');
        return { rows: [...table.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })) };
    }
    if (/SELECT key, value FROM config WHERE key = ANY/i.test(sql)) {
        return { rows: params[0].filter(k => table.has(k)).map(key => ({ key, value: table.get(key) })) };
    }
    return undefined;
});
h.openGates({
    isSuperAdmin: req => req.session.user.role === 'admin',
    isOrgAdminForOrg: async (req, orgId) => req.session.user.orgAdmin === true && orgId === 'org1',
    resolveUserOrgIds: async () => new Set(['org1']),
});

// ── licence: per TARGET org, recorded ───────────────────────────────────
const tiers = require('../license/tiers');
const license = require('../license');
const tierOf = { org1: 'enterprise' };
const licenceCalls = [];
license.resolveVerifiedOrgFeatures = undefined;
license.resolveTier = async (scope) => tierOf[scope?.organizationId] || 'community';
license.hasFeature = async (scope, f) => {
    if (f === 'custom_data_types') licenceCalls.push(scope);
    return tiers.tierHasFeature(tierOf[scope?.organizationId] || 'community', f);
};

const orgShield = require('../core/privacy/orgShield');
orgShield._deps.getAIConfig = async () => ({});

const configStore = require('../stores/configStore');
const registry = require('../core/privacy/customTypes/registry');
const { migrateLegacyTerms } = require('../core/privacy/customTypes/migrate');

const router = require('./orgPrivacyShield');
const api = h.serve('/api/org-privacy-shield', router);
test.after(api.close);

const ADMIN = { id: 'u1', organizationId: 'org1', role: 'user', orgAdmin: true };
const MEMBER = { id: 'u2', organizationId: 'org1', role: 'user', orgAdmin: false };
const KEY = 'org_privacy_shield_org1';
const TESTS_KEY = 'org_org1_custom_data_tests';
const TERMS = [{ id: 't1', label: 'Projectnaam', pattern: 'Aurora', type: 'literal', caseSensitive: false }];
const LEGACY = migrateLegacyTerms('org1', TERMS);
const NEW = { id: 'cdt_00000000a1', name: 'Customer numbers', description: 'KL numbers', method: 'pattern', tokenKey: 'customer_number', pattern: { source: 'KL-\\d{5}', caseSensitive: false } };

const stored = () => JSON.parse(table.get(KEY));
async function seed(row) {
    table.clear();
    table.set(KEY, JSON.stringify(row));
    await configStore.setConfig(KEY, row); // also busts the process cache
}
function body(over = {}) {
    const doc = stored();
    delete doc.updatedAt; delete doc.updatedBy;
    return { ...doc, ...over };
}

test.beforeEach(async () => {
    registry._resetRegistry();
    tierOf.org1 = 'enterprise';
    licenceCalls.length = 0;
    await seed({ enabled: true, piiDetectionCategories: ['Email'], customSensitiveTerms: TERMS });
});

test('GET: an old row shows its terms as migrated types, switched on; tests only for an admin', async () => {
    const res = await api.call('GET', '/api/org-privacy-shield/org1', { user: ADMIN });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.customDataTypes.map(t => [t.id, t.method, t.legacy, t.tokenKey]), [[LEGACY[0].id, 'words', true, 'customterm']]);
    assert.deepEqual(res.body.piiDetectionCategories, ['Email', LEGACY[0].id]);
    assert.deepEqual(res.body.customDataTests, {});
    const member = await api.call('GET', '/api/org-privacy-shield/org1', { user: MEMBER });
    assert.equal(member.status, 200);
    assert.deepEqual(member.body, {
        enabled: true, piiDetectionAction: 'block', euModeEnabled: false, applyToAutomations: true,
    });
    assert.ok(licenceCalls.length > 0);
    assert.ok(licenceCalls.every(s => s.organizationId === 'org1' && !s.userId), 'the target org\'s licence, never the caller\'s');
});

test('the effective document stays private and an inactive policy reveals no previous choices', async () => {
    const path = '/api/org-privacy-shield/org1';
    const denied = await api.call('GET', path + '/effective', { user: MEMBER });
    assert.equal(denied.status, 403);
    assert.ok(!JSON.stringify(denied.body).includes('Aurora'));
    const allowed = await api.call('GET', path + '/effective', { user: ADMIN });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.summary.shieldEnabled, true);
    await seed({ enabled: false, piiAllowTerms: ['internal'], customSensitiveTerms: TERMS });
    const off = await api.call('GET', path, { user: MEMBER });
    assert.deepEqual(off.body, { enabled: false });
});

test('the switch preserves published settings and the home admin can stage, discard and activate edits', async () => {
    const url = '/api/org-privacy-shield/org1';
    const put = (body) => api.call('PUT', url, { user: ADMIN, body });
    const get = () => api.call('GET', url, { user: ADMIN });
    const before = (await get()).body;
    const saved = await put({ enabled: false, revision: before.revision });
    assert.equal(saved.status, 200);
    assert.equal(stored().enabled, false);
    assert.deepEqual(stored().customSensitiveTerms, TERMS);
    assert.equal(saved.body.config.hasDraft, false);
    const hidden = await api.call('GET', url + '/effective', { user: ADMIN });
    assert.equal(hidden.status, 404);
    assert.ok(!hidden.text.includes('Aurora'));
    const apps = await api.call('GET', url + '/app-exemption-apps', { user: ADMIN });
    assert.equal(apps.status, 200);
    assert.ok(!apps.text.includes('Aurora'));
    assert.equal((await api.call('GET', url + '/app-exemption-apps', { user: MEMBER })).status, 403);
    const stale = await put({ enabled: true, revision: before.revision });
    assert.equal(stale.status, 409);
    const off = (await get()).body;
    assert.equal(off.enabled, false);
    assert.equal(off.customSensitiveTerms[0].pattern, 'Aurora');
    const staged = await put({ enabled: false, revision: off.revision, piiAllowTerms: ['draft'] });
    assert.equal(staged.body.config.hasDraft, true);
    assert.deepEqual(staged.body.config.draftFields, ['piiAllowTerms']);
    assert.equal(stored().piiAllowTerms, undefined);
    assert.equal(await orgShield.resolveOrgShield('org1'), null);
    const discarded = await put({ enabled: false, revision: staged.body.config.revision, discardDraft: true });
    assert.equal(discarded.body.config.hasDraft, false);
    const ready = await put({ enabled: false, revision: discarded.body.config.revision, piiAllowTerms: ['publish me'] });
    const activated = await put({ enabled: true, revision: ready.body.config.revision });
    assert.equal(activated.status, 200, JSON.stringify(activated.body));
    assert.deepEqual(stored().piiAllowTerms, ['publish me']);
    assert.equal(activated.body.config.hasDraft, false);
    assert.equal((await get()).body.enabled, true);
});

test('a premium dormant external policy stays dormant when activation runs after downgrade', async () => {
    const url = '/api/org-privacy-shield/org1';
    const get = () => api.call('GET', url, { user: ADMIN });
    const put = (body) => api.call('PUT', url, { user: ADMIN, body });
    const active = (await get()).body;
    const off = (await put({ enabled: false, revision: active.revision })).body.config;
    const staged = await put({ enabled: false, revision: off.revision, webSearchGuardEnabled: true,
        toolPiiPolicy: { external: { blockCategories: ['Email'] } } });
    assert.equal(staged.body.config.hasDraft, true);
    tierOf.org1 = 'community';
    const locked = (await get()).body;
    assert.equal(locked.capabilities.web_search_guard, false);
    assert.equal(locked.webSearchGuardEnabled, false);
    assert.deepEqual(locked.draftFields, []);
    const internal = await put({ enabled: false, revision: locked.revision,
        toolPiiPolicy: { internal: { blockCategories: ['Person'] } } });
    assert.equal(internal.status, 200);
    const activated = await put({ enabled: true, revision: internal.body.config.revision });
    assert.equal(activated.status, 200, JSON.stringify(activated.body));
    assert.deepEqual(stored()._draft.toolPiiPolicy.external.blockCategories, ['Email']);
    assert.deepEqual(stored().toolPiiPolicy.internal.blockCategories, ['Person']);
    tierOf.org1 = 'enterprise';
    const upgraded = (await get()).body;
    assert.notEqual(upgraded.webSearchGuardEnabled, true);
    assert.deepEqual(stored()._draft.toolPiiPolicy.external.blockCategories, ['Email']);
});

test('test sentences stage in an encrypted row and publish with the confirmed policy', async () => {
    const url = '/api/org-privacy-shield/org1';
    const put = (body) => api.call('PUT', url, { user: ADMIN, body });
    await seed({ enabled: false, customDataTypes: [NEW], piiDetectionCategories: [NEW.id] });
    const before = (await api.call('GET', url, { user: ADMIN })).body;
    const staged = await put({ enabled: false, revision: before.revision,
        customDataTests: { [NEW.id]: { examples: ['KL-42424'] } } });
    assert.equal(staged.status, 200, JSON.stringify(staged.body));
    assert.ok(staged.body.config.draftFields.includes('customDataTests'));
    const draftKey = stored()._draftTestsKey;
    assert.ok(table.has(draftKey));
    assert.ok(!table.has(TESTS_KEY));
    assert.doesNotMatch(table.get(KEY), /KL-42424/);
    assert.doesNotMatch(table.get(draftKey), /KL-42424/);
    assert.equal(await orgShield.resolveOrgShield('org1'), null);
    tierOf.org1 = 'community';
    const locked = (await api.call('GET', url, { user: ADMIN })).body;
    assert.equal(locked.customDataTests, undefined);
    assert.ok(!JSON.stringify(locked).includes(NEW.name));
    tierOf.org1 = 'enterprise';
    const stale = await put({ enabled: true, revision: locked.revision });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'controls_conflict');
    assert.equal(stored().enabled, false);
    assert.ok(table.has(draftKey));
    assert.ok(!table.has(TESTS_KEY));
    const reviewed = (await api.call('GET', url, { user: ADMIN })).body;
    assert.notEqual(reviewed.revision, locked.revision);
    assert.deepEqual(reviewed.customDataTests[NEW.id].examples, ['KL-42424']);
    const activated = await put({ enabled: true, revision: reviewed.revision });
    assert.equal(activated.status, 200, JSON.stringify(activated.body));
    assert.ok(!table.has(draftKey));
    assert.doesNotMatch(table.get(TESTS_KEY), /KL-42424/);
    assert.deepEqual(activated.body.config.customDataTests[NEW.id].examples, ['KL-42424']);
});

test('PUT (Enterprise): types, switches, mirror, tests apart, registry synced', async () => {
    const res = await api.call('PUT', '/api/org-privacy-shield/org1', {
        user: ADMIN,
        body: body({
            customDataTypes: [...LEGACY, NEW],
            piiDetectionCategories: ['Email', LEGACY[0].id, NEW.id, 'cdt_00000000ff'],
            toolPiiPolicy: { external: { blockCategories: ['Email', NEW.id] }, internal: { blockCategories: [] } },
            customDataTests: { [NEW.id]: { examples: ['KL-12345'], sentences: [{ id: 's1', text: 'ref KL-12345', gold: [{ start: 4, end: 12 }], origin: 'own' }] } },
        }),
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.typeErrors.map(e => e.code), ['unknown_type']);
    const row = stored();
    assert.deepEqual(row.customDataTypes.map(t => t.id), [LEGACY[0].id, NEW.id]);
    assert.equal(row.customDataTypes[1].createdBy, 'u1');
    assert.deepEqual(row.piiDetectionCategories, ['Email', LEGACY[0].id, NEW.id]);
    assert.deepEqual(row.toolPiiPolicy.external.blockCategories, ['Email', NEW.id]);
    assert.deepEqual(row.customSensitiveTerms.map(t => [t.id, t.type]), [['t1', 'literal'], [NEW.id, 'regex']], 'the rollback mirror');
    assert.equal('customDataTests' in row, false, 'test sentences never enter the shield row');
    assert.ok(!table.get(KEY).includes('KL-12345'), 'no example value anywhere in the shield row');
    assert.ok(table.has(TESTS_KEY), 'the tests have their own row');
    assert.ok(!table.get(TESTS_KEY).includes('KL-12345'), 'and it is encrypted');
    assert.deepEqual(res.body.config.customDataTests[NEW.id].examples, ['KL-12345']);
    assert.equal(registry.displayNameFor(NEW.id), 'Customer numbers', 'the save route fills the registry');

    const get = await api.call('GET', '/api/org-privacy-shield/org1', { user: ADMIN });
    assert.deepEqual(get.body.customDataTests[NEW.id].sentences[0].gold, [{ start: 4, end: 12 }]);
});

test('a mobile save without the web type editor preserves custom detection, tool selections and examples', async () => {
    const path = '/api/org-privacy-shield/org1';
    const initial = await api.call('PUT', path, {
        user: ADMIN, body: body({
            customDataTypes: [NEW], piiDetectionCategories: [NEW.id, 'Email'],
            toolPiiPolicy: { external: { blockCategories: [NEW.id] } },
            customDataTests: { [NEW.id]: { examples: ['KL-12345'] } },
        }),
    });
    assert.equal(initial.status, 200);
    const mobile = body({
        dlpScope: 'all', piiDetectionCategories: ['Person'],
        toolPiiPolicy: { external: { blockCategories: ['Email'] } },
    });
    delete mobile.customDataTypes;
    delete mobile.customDataTests;
    const saved = await api.call('PUT', path, { user: ADMIN, body: mobile });
    assert.equal(saved.status, 200);
    assert.deepEqual(stored().piiDetectionCategories, ['Person', NEW.id]);
    assert.deepEqual(stored().toolPiiPolicy.external.blockCategories, ['Email', NEW.id]);
    assert.equal(stored().dlpScope, 'all');
    const read = await api.call('GET', path, { user: ADMIN });
    assert.deepEqual(read.body.customDataTests[NEW.id].examples, ['KL-12345']);
});

test('PUT: a type with a bad pattern is kept red; a forged legacy flag is refused', async () => {
    const res = await api.call('PUT', '/api/org-privacy-shield/org1', {
        user: ADMIN,
        body: body({
            customDataTypes: [
                ...LEGACY,
                { ...NEW, pattern: { source: 'KC-(?=\\d{4})' } },
                { ...NEW, id: 'cdt_00000000b2', tokenKey: 'sneaky', legacy: true },
            ],
        }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.typeErrors.map(e => [e.id, e.code]).sort(), [[NEW.id, 'pattern_invalid'], ['cdt_00000000b2', 'legacy_forged']]);
    const row = stored();
    assert.deepEqual(row.customDataTypes.map(t => [t.id, t.status || 'ok']), [[LEGACY[0].id, 'ok'], [NEW.id, 'invalid']]);
    assert.deepEqual(row.customSensitiveTerms.map(t => t.id), ['t1'], 'a red type is not mirrored');
});

test('PUT: a test set over its size limit refuses the save', async () => {
    const huge = { [NEW.id]: { examples: ['x'], sentences: Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, text: 'y'.repeat(300), origin: 'own' })) } };
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`cdt_${String(i).padStart(10, '0')}`, huge[NEW.id]]));
    const types = Object.keys(many).map((id, i) => ({ ...NEW, id, tokenKey: `k${'abcdefghijklmnopqrstuvwxyz'[i % 26]}${'abcdefghijklmnopqrstuvwxyz'[Math.floor(i / 26)]}x` }));
    const res = await api.call('PUT', '/api/org-privacy-shield/org1', { user: ADMIN, body: body({ customDataTypes: types, customDataTests: many }) });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'custom_data_tests_too_large');
    assert.equal(stored().customDataTypes, undefined, 'nothing was saved');
});

test('Community: migrated types stay; removing one is accepted, adding or editing is frozen', async () => {
    tierOf.org1 = 'community';
    const add = await api.call('PUT', '/api/org-privacy-shield/org1', {
        user: ADMIN,
        body: body({ customDataTypes: [...LEGACY, NEW], piiDetectionCategories: ['Email', LEGACY[0].id, NEW.id], customDataTests: {} }),
    });
    assert.equal(add.status, 200);
    assert.deepEqual(add.body.clamped_fields.sort(), ['customDataTests', 'customDataTypes']);
    assert.deepEqual(stored().customDataTypes.map(t => t.id), [LEGACY[0].id], 'frozen: the migrated type, now written');
    assert.deepEqual(stored().piiDetectionCategories, ['Email', LEGACY[0].id]);
    assert.equal('customDataTests' in add.body.config, false);
    assert.equal(table.has(TESTS_KEY), false);

    const remove = await api.call('PUT', '/api/org-privacy-shield/org1', { user: ADMIN, body: body({ customDataTypes: [] }) });
    assert.equal(remove.status, 200);
    assert.equal(remove.body.clamped_fields, undefined);
    assert.deepEqual(stored().customDataTypes, []);
    assert.deepEqual(stored().customSensitiveTerms, [], 'the mirror follows');
    assert.deepEqual(stored().piiDetectionCategories, ['Email']);
});

test('a legacy client saving customSensitiveTerms still gets per-term errors', async () => {
    const res = await api.call('PUT', '/api/org-privacy-shield/org1', {
        user: ADMIN,
        body: body({ customSensitiveTerms: [...TERMS, { id: 'bad', label: 'Bad', pattern: '([', type: 'regex' }, { id: 'new', label: 'Nieuw', pattern: 'Borealis', type: 'literal' }] }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.termErrors.map(e => e.id), ['bad']);
    assert.deepEqual(stored().customDataTypes.map(t => t.legacyTermId), ['t1', 'new']);
    assert.deepEqual(stored().customSensitiveTerms.map(t => t.id), ['t1', 'new']);
});

test('a non-admin cannot save', async () => {
    const res = await api.call('PUT', '/api/org-privacy-shield/org1', { user: MEMBER, body: body({ customDataTypes: [NEW] }) });
    assert.equal(res.status, 403);
});

const url = '/api/org-privacy-shield/org1';
const readPolicy = async () => (await api.call('GET', url, { user: ADMIN })).body;
async function savePolicy(overrides) {
    const row = await readPolicy();
    const res = await api.call('PUT', url, { user: ADMIN, body: { enabled: row.enabled, revision: row.revision, ...overrides } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.config;
}

for (const legacy of [
    { guard: true, categories: ['PhoneNumber'], expect: ['PhoneNumber'] },
    { guard: true, categories: [], expect: ['Email'] },
    { guard: false, categories: ['PhoneNumber'], expect: [] },
]) {
    test(`legacy guard keeps external rules after pause and an internal edit: ${JSON.stringify(legacy)}`, async () => {
        await seed({ enabled: true, webSearchGuardEnabled: legacy.guard,
            webSearchGuardPiiCategories: legacy.categories, piiDetectionCategories: ['Email'] });
        await savePolicy({ enabled: false });
        assert.equal(stored().toolPiiPolicy, undefined);
        await savePolicy({ enabled: true });
        assert.equal(stored().toolPiiPolicy, undefined);
        assert.deepEqual((await orgShield.resolveOrgShield('org1')).toolPiiPolicy.external.blockCategories, legacy.expect);
        tierOf.org1 = 'community';
        await savePolicy({ enabled: false });
        await savePolicy({ toolPiiPolicy: { internal: { blockCategories: ['Person'] } } });
        await savePolicy({ enabled: true });
        tierOf.org1 = 'enterprise';
        const policy = await orgShield.resolveOrgShield('org1');
        assert.deepEqual(policy.toolPiiPolicy.external.blockCategories, legacy.expect);
        assert.deepEqual(policy.toolPiiPolicy.internal.blockCategories, ['Person']);
    });
}

for (const paused of [false, true]) {
    test(`Community can remove a visible legacy type while retaining paid data: paused=${paused}`, async () => {
        await seed({ enabled: true, customDataTypes: [...LEGACY, NEW], customSensitiveTerms: TERMS,
            piiDetectionCategories: ['Email', LEGACY[0].id, NEW.id], explicitPiiCategories: true,
            toolPiiPolicy: { internal: { blockCategories: [NEW.id], appExemptions: { 'nextcloud-mail': [NEW.id] } } } });
        await savePolicy({ customDataTests: { [NEW.id]: { examples: ['KL-10101'] } } });
        if (paused) {
            await savePolicy({ enabled: false });
            await savePolicy({ customDataTypes: [...LEGACY, { ...NEW, name: 'Pending paid edit' }],
                customDataTests: { [NEW.id]: { examples: ['KL-20202'] } } });
        }
        tierOf.org1 = 'community';
        assert.deepEqual((await readPolicy()).customDataTypes.map(t => t.id), [LEGACY[0].id]);
        await savePolicy({ customDataTypes: [], piiDetectionCategories: ['Email'],
            toolPiiPolicy: { internal: { blockCategories: [], appExemptions: {} } } });
        if (paused) {
            assert.ok(stored().customDataTypes.some(t => t.id === LEGACY[0].id));
            await savePolicy({ enabled: true });
            assert.equal(stored()._draft.customDataTypes[0].name, 'Pending paid edit');
            assert.ok(stored()._draftTestsKey);
        }
        assert.deepEqual(stored().customDataTypes.map(t => t.id), [NEW.id]);
        assert.equal(stored().customDataTypes[0].name, NEW.name);
        assert.ok(stored().piiDetectionCategories.includes(NEW.id));
        assert.deepEqual(stored().toolPiiPolicy.internal.blockCategories, [NEW.id]);
        assert.deepEqual(stored().toolPiiPolicy.internal.appExemptions, { 'nextcloud-mail': [NEW.id] });
        tierOf.org1 = 'enterprise';
        assert.deepEqual((await readPolicy()).customDataTests[NEW.id].examples, ['KL-10101']);
    });
}

test('a revoked grant also invalidates the editor revision without writing policy', async () => {
    const reviewed = await readPolicy();
    const before = table.get(KEY);
    tierOf.org1 = 'community';
    const result = await api.call('PUT', url, { user: ADMIN, body: {
        enabled: true, revision: reviewed.revision, piiAllowTerms: ['changed'],
    } });
    assert.equal(result.status, 409);
    assert.equal(table.get(KEY), before);
});
