/**
 * What the two Privacy Shield saves accept, and what they say when they refuse
 * (routes/orgPrivacyShield.js, PUT /:orgId and PUT /user/me).
 *
 * Both saves rebuild the whole row from the body, and every field was read
 * with a fall-back. The fall-backs are what this file pins shut, because each
 * one answered "saved" while writing something else:
 *
 *   - `dlpEnabled: "false"` (a string) switched DLP ON;
 *   - `attachmentLargeInputPolicy: 'fail_closd'` became fail_OPEN;
 *   - `piiDetectionConfidenceThreshold: 70` was stored, and nothing scores 70;
 *   - `customSensitiveTerms: {…}` wiped every custom term;
 *   - `dlpEnabeld: true` was dropped, and the rebuild wrote DLP off;
 *   - `scope: { userInput: true }` switched output scanning OFF;
 *   - `privacy_scan_knowledge_bases: false` was never written at all.
 *
 * And the one thing the schema must NOT do: refuse the keys an older release
 * wrote into the row, which the admin page sends straight back.
 *
 * Run: cd server && node --test routes/orgPrivacyShield.validation.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// Every store write lands in `touched`. A refused request must leave it empty.
const touched = [];
const rows = {};
let databaseHome = 'org1';
let licenceReadable = true;
const pass = (req, res, next) => next();

const MOCKS = {
    '../stores/configStore': {
        getConfig: async (key) => (rows[key] !== undefined ? rows[key] : null),
        mutateConfig: async (key, fn) => {
            const value = fn(rows[key] ?? null);
            touched.push({ what: 'mutateConfig', args: [key, value] });
            rows[key] = value;
            return value;
        },
        setConfig: async (key, value) => { touched.push({ what: 'setConfig', args: [key, value] }); rows[key] = value; return true; },
    },
    '../stores/userStore': { getUser: async () => ({ organizationId: databaseHome }) },
    '../auth': { resolveUserOrgIds: async () => new Set(['org1']) },
    '../auth/permissions': {
        requireAuth: pass,
        isSuperAdmin: req => req.session.user.role === 'admin',
        isOrgAdminForOrg: async (req, orgId) => req.session.user.orgAdmin === true && orgId === 'org1',
    },
    '../license': { resolveTier: async () => { if (!licenceReadable) throw new Error('test licence unavailable'); return 'enterprise'; }, tiers: { tierHasFeature: () => true } },
    '../core/dlp/customTerms': { invalidate() {} },
    '../compliance/events': { EVENTS: { DLP_CONFIG_CHANGED: 'x' }, emit() {} },
    '../core/privacy/orgShield': {
        resolveOrgShield: async () => null,
        classifyToolClass: (name) => (name.startsWith('nextcloud') ? 'internal' : 'external'),
    },
    // The per-app exceptions: their audit lines, and which apps the org has.
    '../telemetry/log': { info: (...a) => logLines.push(a.join(' ')), warn() {}, error() {}, debug() {} },
    '../usecases/integrations/orgIntegrationAvailability.mts': {
        resolveOrgIntegrationAvailability: async () => ({ integrations: { gmail: { available: false }, outlook: { available: true } } }),
    },
};
const logLines = [];

// The tool registry the exceptions are checked against (a feature module): three synthetic apps.
const { installResolveStub } = require('../testUtils/stubRequire');
const REGISTRY_TOOLS = { outlook: 'outlook_compose', gmail: 'gmail_compose', 'nextcloud-mail': 'nextcloud_mail_send' };
const restoreRegistry = installResolveStub({
    '../automation/toolRegistry': {
        ALL_TOOL_APPS: Object.keys(REGISTRY_TOOLS).map(app => ({ app, label: `Label ${app}` })),
        loadToolsResult: (entry) => ({ ok: true, tools: [{ function: { name: REGISTRY_TOOLS[entry.app] } }] }),
    },
});

const MOCK_IDS = {};
for (const [request, exportsObj] of Object.entries(MOCKS)) {
    const mockId = `mock:org-privacy-shield-validation:${request}`;
    MOCK_IDS[request] = mockId;
    require.cache[mockId] = { id: mockId, filename: mockId, loaded: true, exports: exportsObj };
}
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
    if (parent && /routes[\\/](orgPrivacyShield(Apps)?|orgShieldAccess)\.js$/.test(parent.filename)
        && Object.prototype.hasOwnProperty.call(MOCK_IDS, request)) {
        return MOCK_IDS[request];
    }
    return originalResolve.call(this, request, parent, ...rest);
};

const router = require('./orgPrivacyShield');
test.after(() => { Module._resolveFilename = originalResolve; restoreRegistry(); });

// A schema refusal travels as an error to the terminal handler, so the
// harness has to answer one the way index.js does.
const { terminalErrorHandler } = require('../core/http/terminalErrorHandler');

function dispatch({ method, url, body, orgAdmin = true, platform = false }) {
    return new Promise((resolve, reject) => {
        const req = {
            method, url, originalUrl: url, path: url, body, query: {}, headers: {},
            session: { user: { id: 'u1', orgAdmin, role: platform ? 'admin' : 'user' } }, get() { return undefined; },
        };
        const res = {
            statusCode: 200, headersSent: false,
            status(c) { this.statusCode = c; return this; },
            json(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
            send(b) { this.body = b; this.headersSent = true; resolve(this); return this; },
            end() { this.headersSent = true; resolve(this); return this; },
        };
        router(req, res, (err) => {
            if (!err) return reject(new Error(`fell through: ${method} ${url}`));
            terminalErrorHandler(err, req, res, (e) => reject(e));
        });
    });
}

const ORG_KEY = 'org_privacy_shield_org1';
const USER_KEY = 'user_privacy_shield_u1';

/**
 * What the admin page really sends for an org that never saved: the GET's
 * default document, with the page's own fields laid over it
 * (agent-hub useOrgShield.js buildPayload).
 */
function pageBody(over = {}) {
    return {
        enabled: true, collectionIds: [], scope: { userInput: true, agentOutput: true }, action: 'delete',
        euModeEnabled: false, piiDetectionCategories: ['Person'], piiDetectionConfidenceThreshold: 0.7,
        piiDetectionAction: 'block', piiFailureMode: 'fail_closed', attachmentLargeInputPolicy: 'fail_open',
        webSearchGuardPiiCategories: [], toolPiiPolicy: { external: { blockCategories: [] }, internal: { blockCategories: [] } },
        monitorIntegrations: false, applyToAutomations: true, piiAllowTerms: [], piiAllowPublicOrgs: true,
        webSearchGuardEnabled: false, disableSearchOnUpload: false, privacy_scan_knowledge_bases: true,
        showRawPayload: false, dlpEnabled: false, dlpMode: 'ask', dlpAlwaysReview: false, customSensitiveTerms: [],
        ...over,
    };
}

async function refused(request, field) {
    const res = await dispatch(request);
    assert.strictEqual(res.statusCode, 400, JSON.stringify(res.body));
    assert.ok(res.body.details.some((d) => d.path === field), `the 400 must name ${field}: ${JSON.stringify(res.body.details)}`);
    assert.ok(!/Required|Invalid enum value|Expected/.test(res.body.error), `a sentence, not zod: ${res.body.error}`);
    assert.deepStrictEqual(touched, [], 'a refused save writes nothing');
    return res;
}

test.beforeEach(() => {
    touched.length = 0;
    databaseHome = 'org1';
    licenceReadable = true;
    for (const k of Object.keys(rows)) delete rows[k];
    rows[ORG_KEY] = { enabled: true };
});

// ═══ The org shield ═════════════════════════════════════════════════

test('a verified home administrator can provision the organisation with a fresh revision', async () => {
    delete rows[ORG_KEY];
    databaseHome = 'org_other';
    assert.deepStrictEqual((await dispatch({ method: 'GET', url: '/org1' })).body, { enabled: false });
    const denied = await dispatch({ method: 'PUT', url: '/org1', body: pageBody() });
    assert.strictEqual(denied.statusCode, 404);
    assert.strictEqual(touched.length, 0);
    databaseHome = 'org1';
    const { body: setup } = await dispatch({ method: 'GET', url: '/org1' });
    assert.strictEqual(setup.enabled, false);
    assert.strictEqual(setup.capabilities.pii_tokenize, true);
    assert.strictEqual((await dispatch({ method: 'PUT', url: '/org1', body: pageBody() })).statusCode, 409);
    const res = await dispatch({ method: 'PUT', url: '/org1', body: pageBody({ revision: setup.revision }) });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.strictEqual(rows[ORG_KEY].enabled, true);
});

test('a managed edit rejects stale concurrent revisions, including an old browser without a revision', async () => {
    const { body: before } = await dispatch({ method: 'GET', url: '/org1' });
    const edit = changes => dispatch({ method: 'PUT', url: '/org1', body: { enabled: true, revision: before.revision, ...changes } });
    const results = await Promise.all([edit({ dlpEnabled: true }), edit({ action: 'redact' })]);
    assert.deepStrictEqual(results.map(r => r.statusCode).sort(), [200, 409]);
    const conflict = results.find(r => r.statusCode === 409);
    assert.strictEqual(conflict.body.code, 'controls_conflict');
    assert.strictEqual(touched.length, 1);
    assert.strictEqual((await dispatch({ method: 'PUT', url: '/org1', body: { enabled: false } })).statusCode, 409);
});

test('licence or document read errors do not overwrite the published policy', async () => {
    licenceReadable = false;
    assert.strictEqual((await dispatch({ method: 'PUT', url: '/org1', body: { enabled: false } })).statusCode, 503);
    licenceReadable = true;
    rows[ORG_KEY] = 'unreadable';
    assert.strictEqual((await dispatch({ method: 'PUT', url: '/org1', body: { enabled: false } })).statusCode, 503);
    assert.deepStrictEqual(touched, []);
});

test('initial Off save retains seeded choices and rejects unknown category IDs', async () => {
    delete rows[ORG_KEY];
    rows.ai = { piiDetectionCategories: ['Email'] };
    const initial = (await dispatch({ method: 'GET', url: '/org1' })).body;
    const saved = await dispatch({ method: 'PUT', url: '/org1', body: { enabled: false, revision: initial.revision } });
    assert.strictEqual(saved.statusCode, 200);
    assert.deepStrictEqual(saved.body.config.piiDetectionCategories, ['Email']);
    rows.ai = { piiDetectionCategories: ['Person'] };
    const before = (await dispatch({ method: 'GET', url: '/org1' })).body;
    assert.deepStrictEqual(before.piiDetectionCategories, ['Email']);
    const edit = changes => dispatch({ method: 'PUT', url: '/org1', body: { enabled: false, revision: before.revision, ...changes } });
    const invalid = await edit({ piiDetectionCategories: ['EmailTypo'] });
    assert.strictEqual(invalid.statusCode, 400);
    const alias = await edit({ piiDetectionCategories: ['EUNationalIdentificationNumber'] });
    assert.strictEqual(alias.statusCode, 200);
    assert.deepStrictEqual(alias.body.config.piiDetectionCategories, ['NationalIdentificationNumber']);
});

test('dlpEnabled "false" (a string) is refused, not read as ON', async () => {
    await refused({ method: 'PUT', url: '/org1', body: pageBody({ dlpEnabled: 'false' }) }, 'body.dlpEnabled');
});

test('a misspelled fail_closed is refused, not stored as fail_open', async () => {
    const res = await refused({
        method: 'PUT', url: '/org1', body: pageBody({ attachmentLargeInputPolicy: 'fail_closd' }),
    }, 'body.attachmentLargeInputPolicy');
    assert.strictEqual(res.body.error, 'attachmentLargeInputPolicy is fail_closed or fail_open.');
});

test('a threshold given as a percentage is refused, not stored where nothing scores', async () => {
    await refused({ method: 'PUT', url: '/org1', body: pageBody({ piiDetectionConfidenceThreshold: 70 }) }, 'body.piiDetectionConfidenceThreshold');
});

test('custom terms that are not a list are refused instead of wiping the list', async () => {
    rows[ORG_KEY] = pageBody({ customSensitiveTerms: [{ id: 't1', label: 'Project', pattern: 'Apollo', type: 'literal' }] });
    await refused({ method: 'PUT', url: '/org1', body: pageBody({ customSensitiveTerms: { id: 't1' } }) }, 'body.customSensitiveTerms');
    assert.strictEqual(rows[ORG_KEY].customSensitiveTerms.length, 1, 'the stored term is still there');
});

test('a body that does not say whether the shield is on is refused in words', async () => {
    const body = pageBody();
    delete body.enabled;
    const res = await refused({ method: 'PUT', url: '/org1', body }, 'body.enabled');
    assert.strictEqual(res.body.error, 'Say whether the Privacy Shield is on: enabled is true or false.');
});

test('a scope that leaves out agentOutput keeps output scanning ON, as a missing scope always did', async () => {
    const res = await dispatch({ method: 'PUT', url: '/org1', body: pageBody({ scope: { userInput: true } }) });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(rows[ORG_KEY].scope, { userInput: true, agentOutput: true });
});

test('a scope flag of "false" (a string) or a misspelled one is refused', async () => {
    await refused({ method: 'PUT', url: '/org1', body: pageBody({ scope: { userInput: true, agentOutput: 'false' } }) }, 'body.scope.agentOutput');
    const res = await refused({ method: 'PUT', url: '/org1', body: pageBody({ scope: { userInput: true, agentOuput: false } }) }, 'body.scope.agentOuput');
    assert.strictEqual(res.body.error, 'scope.agentOuput is not a Privacy Shield setting.');
});

test('the legacy tool flags of an old scope are accepted when the page sends them back', async () => {
    rows[ORG_KEY] = { ...pageBody(), scope: { userInput: true, agentOutput: false, toolInput: true, toolOutput: true } };
    const res = await dispatch({
        method: 'PUT', url: '/org1',
        body: pageBody({ scope: { userInput: true, agentOutput: false, toolInput: true, toolOutput: true } }),
    });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(rows[ORG_KEY].scope, { userInput: true, agentOutput: false }, 'and dropped on write');
});

test('a misspelled setting is refused, not dropped while the rebuild writes it off', async () => {
    const res = await refused({ method: 'PUT', url: '/org1', body: pageBody({ dlpEnabeld: true }) }, 'body.dlpEnabeld');
    assert.strictEqual(res.body.error, 'dlpEnabeld is not a Privacy Shield setting.');
});

test('a key an older release wrote into the row is accepted when the page sends it back', async () => {
    rows[ORG_KEY] = { ...pageBody(), moderationEnabled: false, azurePiiEnabled: true, updatedAt: 'x', updatedBy: 'u0' };
    const res = await dispatch({
        method: 'PUT', url: '/org1',
        body: pageBody({ moderationEnabled: false, azurePiiEnabled: true, stalenessWarnings: [], clamped_fields: [], updatedAt: 'x' }),
    });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.strictEqual(rows[ORG_KEY].moderationEnabled, false, 'a patch preserves stored choices');
    assert.ok(!('stalenessWarnings' in rows[ORG_KEY]), 'a response-only key is never persisted');
});

test('switching knowledge-base scanning off now sticks', async () => {
    const res = await dispatch({ method: 'PUT', url: '/org1', body: pageBody({ privacy_scan_knowledge_bases: false }) });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.strictEqual(rows[ORG_KEY].privacy_scan_knowledge_bases, false);
    await dispatch({ method: 'PUT', url: '/org1', body: pageBody({ privacy_scan_knowledge_bases: undefined }) });
    assert.strictEqual(rows[ORG_KEY].privacy_scan_knowledge_bases, false, 'an omitted field keeps its saved value');
});

test('a custom term with an unknown type or a string caseSensitive is reported, not saved', async () => {
    const res = await dispatch({
        method: 'PUT', url: '/org1',
        body: pageBody({
            customSensitiveTerms: [
                { id: 'a', label: 'Dot', pattern: 'a.b', type: 'litteral' },
                { id: 'b', label: 'Acme', pattern: 'ACME', type: 'literal', caseSensitive: 'false' },
                { id: 'c', label: 'Kept', pattern: 'Apollo', type: 'literal', caseSensitive: false },
            ],
        }),
    });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body.termErrors.map((e) => e.id), ['a', 'b']);
    assert.deepStrictEqual(rows[ORG_KEY].customSensitiveTerms.map((t) => t.id), ['c']);
});

test('a non-admin is still answered 403 for a well-formed body', async () => {
    const res = await dispatch({ method: 'PUT', url: '/org1', body: pageBody(), orgAdmin: false });
    assert.strictEqual(res.statusCode, 403);
    assert.deepStrictEqual(touched, []);
});

// ═══ Per-app exceptions (core/privacy/toolPiiExemptions.mts) ═══════

const IBAN = 'InternationalBankingAccountNumber';
const withExemptions = (appExemptions, blockCategories = ['Person', 'Email', IBAN]) => pageBody({
    toolPiiPolicy: { external: { blockCategories, appExemptions }, internal: { blockCategories: [] } },
});

test('all four category lists persist canonical detector IDs and remove duplicate aliases', async () => {
    const body = pageBody({
        piiDetectionCategories: ['email', 'Email'],
        webSearchGuardPiiCategories: ['iban'],
        toolPiiPolicy: { external: { blockCategories: ['email address'] }, internal: { blockCategories: ['AzureStorageAccountKey'] } },
    });
    const res = await dispatch({ method: 'PUT', url: '/org1', body });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(rows[ORG_KEY].piiDetectionCategories, ['Email']);
    assert.deepEqual(res.body.config.piiDetectionCategories, ['Email']);
    assert.deepEqual(rows[ORG_KEY].webSearchGuardPiiCategories, [IBAN]);
    assert.deepEqual(rows[ORG_KEY].toolPiiPolicy.external.blockCategories, ['Email']);
    assert.deepEqual(rows[ORG_KEY].toolPiiPolicy.internal.blockCategories, ['ApiKeyOrSecret']);
});

for (const enabled of [true, false]) {
    test(`an exception-only edit preserves the block lists while ${enabled ? 'active' : 'paused'}`, async () => {
        const blockCategories = ['Email', 'ApiKeyOrSecret'];
        const external = { blockCategories, appExemptions: { outlook: ['Email'] } };
        const internal = { blockCategories: ['Person'] };
        rows[ORG_KEY] = { enabled: true, toolPiiPolicy: { external, internal } };
        const save = async body => {
            const res = await dispatch({ method: 'PUT', url: '/org1', body });
            assert.equal(res.statusCode, 200);
            return res.body.config;
        };
        const before = (await dispatch({ method: 'GET', url: '/org1' })).body;
        const policy = enabled ? before : await save({ enabled, revision: before.revision });
        const edited = await save({ enabled, revision: policy.revision, toolPiiPolicy: { external: { appExemptions: {} } } });
        assert.deepEqual(edited.toolPiiPolicy, { external: { blockCategories }, internal });
        if (!enabled) {
            assert.deepEqual(rows[ORG_KEY].toolPiiPolicy.external.appExemptions, { outlook: ['Email'] });
            await save({ enabled: true, revision: edited.revision });
        }
        assert.deepEqual(rows[ORG_KEY].toolPiiPolicy, { external: { blockCategories }, internal });
    });
}

test('an exception for a known app is stored, keeping only categories the class blocks', async () => {
    logLines.length = 0;
    const res = await dispatch({ method: 'PUT', url: '/org1', body: withExemptions({ outlook: ['Person', 'Email', 'Medication'] }) });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(rows[ORG_KEY].toolPiiPolicy.external, { blockCategories: ['Person', 'Email', IBAN], appExemptions: { outlook: ['Person', 'Email'] } });
    assert.deepStrictEqual(rows[ORG_KEY].toolPiiPolicy.internal, { blockCategories: [] });
    const audit = logLines.find(l => l.includes('[OrgPrivacyShield] org=org1 actor=u1 revision='));
    assert.match(audit, /updated=.*toolPiiPolicy/);
    assert.doesNotMatch(audit, /outlook|Person|Email/);
    assert.ok(logLines.includes('[OrgPrivacyShield] app exception changed org=org1 by=u1 class=external app=outlook added=Email,Person removed=-'));
});

test('a save without exceptions writes no appExemptions key at all', async () => {
    const res = await dispatch({ method: 'PUT', url: '/org1', body: withExemptions(undefined) });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.strictEqual(JSON.stringify(rows[ORG_KEY].toolPiiPolicy), JSON.stringify({ external: { blockCategories: ['Person', 'Email', IBAN] }, internal: { blockCategories: [] } }));
});

test('a client that does not send exceptions (an older page, the mobile app) keeps the stored ones', async () => {
    rows[ORG_KEY] = { enabled: true, toolPiiPolicy: { external: { blockCategories: ['Person', 'Email'], appExemptions: { outlook: ['Person', 'Email'] } } } };
    const res = await dispatch({ method: 'PUT', url: '/org1', body: withExemptions(undefined, ['Email', IBAN]) });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(rows[ORG_KEY].toolPiiPolicy.external.appExemptions, { outlook: ['Email'] }, 'kept, narrowed to what is still blocked');
});

test('an empty exception list removes the stored ones', async () => {
    rows[ORG_KEY] = { enabled: true, toolPiiPolicy: { external: { blockCategories: ['Email'], appExemptions: { outlook: ['Email'] } } } };
    const res = await dispatch({ method: 'PUT', url: '/org1', body: withExemptions({}) });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.ok(!('appExemptions' in rows[ORG_KEY].toolPiiPolicy.external));
});

test('a secret or an identity-document number can never be exempted', async () => {
    const field = 'body.toolPiiPolicy.external.appExemptions.outlook';
    for (const hard of ['ApiKeyOrSecret', 'PassportNumber', 'DriversLicenseNumber']) {
        rows[ORG_KEY] = undefined;
        const res = await refused({ method: 'PUT', url: '/org1', body: withExemptions({ outlook: [hard] }, [hard]) }, field);
        assert.match(res.body.error, /stays blocked for every tool/);
    }
});

test('an unknown app, an unknown category or an id that is not one of the org\'s types is refused', async () => {
    await refused({ method: 'PUT', url: '/org1', body: withExemptions({ 'no-such-app': ['Person'] }) }, 'body.toolPiiPolicy.external.appExemptions.no-such-app');
    await refused({ method: 'PUT', url: '/org1', body: withExemptions({ outlook: ['Nonsense'] }) }, 'body.toolPiiPolicy.external.appExemptions.outlook');
    await refused({ method: 'PUT', url: '/org1', body: withExemptions({ outlook: ['cdt_0123456789'] }) }, 'body.toolPiiPolicy.external.appExemptions.outlook');
});

test('the apps an exception can be made for: admins only, without the apps the org does not have', async () => {
    const res = await dispatch({ method: 'GET', url: '/org1/app-exemption-apps' });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body.apps, [
        { id: 'nextcloud-mail', label: 'Label nextcloud-mail', classes: ['internal'] },
        { id: 'outlook', label: 'Label outlook', classes: ['external'] },
    ]);
    const denied = await dispatch({ method: 'GET', url: '/org1/app-exemption-apps', orgAdmin: false });
    assert.strictEqual(denied.statusCode, 403);
});

// ═══ The personal shield ════════════════════════════════════════════

/** What both clients send: the GET's document with their change laid over it. */
function personalBody(over = {}) {
    return {
        enabled: true, euModeEnabled: false, disableSearchOnUpload: false, piiDetectionEnabled: true,
        piiDetectionCategories: [], piiDetectionConfidenceThreshold: 0.7, piiDetectionAction: 'tokenize',
        piiFailureMode: 'fail_closed', showRawPayload: false, implicitDefault: true,
        ...over,
    };
}

test('the mobile app\'s echo of the secure default saves', async () => {
    const res = await dispatch({ method: 'PUT', url: '/user/me', body: personalBody() });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.strictEqual(rows[USER_KEY].enabled, true);
    assert.ok(!('implicitDefault' in rows[USER_KEY]));
});

test('only an explicit false turns personal detection off, keeping the other preferences', async () => {
    const body = personalBody({ euModeEnabled: true });
    delete body.piiDetectionEnabled;
    await dispatch({ method: 'PUT', url: '/user/me', body });
    assert.equal(rows[USER_KEY].piiDetectionEnabled, true);
    await dispatch({ method: 'PUT', url: '/user/me', body: { ...body, piiDetectionEnabled: false } });
    assert.equal(rows[USER_KEY].enabled, true);
    assert.equal(rows[USER_KEY].euModeEnabled, true);
    assert.equal(rows[USER_KEY].piiDetectionEnabled, false);
});

test('a personal save that leaves out `enabled` is refused, not read as "shield off"', async () => {
    const body = personalBody();
    delete body.enabled;
    await refused({ method: 'PUT', url: '/user/me', body }, 'body.enabled');
});

test('a personal threshold of 70 is refused instead of clamped to 1', async () => {
    await refused({ method: 'PUT', url: '/user/me', body: personalBody({ piiDetectionConfidenceThreshold: 70 }) }, 'body.piiDetectionConfidenceThreshold');
});

test('a personal action the personal shield does not have is refused, not read as tokenize', async () => {
    await refused({ method: 'PUT', url: '/user/me', body: personalBody({ piiDetectionAction: 'warn' }) }, 'body.piiDetectionAction');
});

test('a misspelled personal setting is refused', async () => {
    await refused({ method: 'PUT', url: '/user/me', body: personalBody({ euMode: true }) }, 'body.euMode');
});

test('model host exceptions require a full hostname with a registrable domain and apply only on label boundaries', async () => {
    for (const host of ['com', 'co.uk', 'github.io', 's3.amazonaws.com', '*.company.test', 'https://models.company.test',
        'models.company.test/path', 'a@b.test', 'model..test', '127.0.0.1', 'models.test:70000', 'models.test:80:81']) {
        await refused({ method: 'PUT', url: '/org1', body: { enabled: true, dlpAllowlistedHosts: [host] } }, 'body.dlpAllowlistedHosts');
    }
    const input = ['Models.Company.test', 'models.company.test', 'api.company.test:8443'];
    const res = await dispatch({ method: 'PUT', url: '/org1', body: { enabled: true, dlpAllowlistedHosts: input } });
    assert.equal(res.statusCode, 200);
    const hosts = res.body.config.dlpAllowlistedHosts;
    assert.deepEqual(hosts, ['models.company.test', 'api.company.test:8443']);
    const { isPrivateHost } = require('../core/providers/classification');
    assert.equal(isPrivateHost('https://models.company.test', hosts), true);
    assert.equal(isPrivateHost('https://lab.models.company.test', hosts), true);
    assert.equal(isPrivateHost('https://othermodels.company.test', hosts), false);
    assert.equal(isPrivateHost('https://models.company.test.elsewhere.test', hosts), false);
    assert.equal(isPrivateHost('https://api.company.test', hosts), false);
    assert.equal(isPrivateHost('https://api.company.test:8443', hosts), true);
});

test('the pattern selector returns names only, rejects invalid choices and revalidates the library at activation', async () => {
    const rules = [{ id: 'one', name: 'Private pattern', pattern: 'demo-[0-9]+' }, { id: 'bad', pattern: '(' }];
    rows.ai = { regexGuardrails: { rules, collections: [
        { id: 'orders', name: 'Orders', ruleIds: ['one'] },
        { id: 'old', name: 'Archived', ruleIds: ['bad'] },
    ] } };
    const { body: view } = await dispatch({ method: 'GET', url: '/org1' });
    assert.deepEqual(view.patternCollections, [{ id: 'orders', name: 'Orders' }, { id: 'old', name: 'Archived' }]);
    const member = await dispatch({ method: 'GET', url: '/org1', orgAdmin: false });
    assert.equal(member.body.patternCollections, undefined);
    for (const id of ['old', 'unknown']) {
        await refused({ method: 'PUT', url: '/org1', body: { enabled: true, collectionIds: [id] } }, 'body.collectionIds');
    }
    const saved = await dispatch({ method: 'PUT', url: '/org1', body: {
        enabled: false, revision: view.revision, action: 'redact', collectionIds: ['orders'], scope: { agentOutput: false },
    } });
    assert.equal(saved.statusCode, 200);
    assert.equal(rows[ORG_KEY].collectionIds, undefined);
    assert.deepEqual(saved.body.config.collectionIds, ['orders']);
    assert.equal(rows[ORG_KEY].patternCollections, undefined);
    const revision = saved.body.config.revision;
    rows.ai.regexGuardrails.collections = [];
    touched.length = 0;
    await refused({ method: 'PUT', url: '/org1', body: { enabled: true, revision } }, 'body.collectionIds');
    assert.equal(rows[ORG_KEY].enabled, false);
    const corrected = await dispatch({ method: 'PUT', url: '/org1', body: { enabled: true, revision, collectionIds: [] } });
    assert.equal(corrected.statusCode, 200);
    assert.deepEqual(rows[ORG_KEY].scope, { userInput: true, agentOutput: false });
    assert.equal(rows[ORG_KEY].action, 'redact');
});

test('editing notebook failures on a legacy policy preserves the general scan policy', async () => {
    rows[ORG_KEY] = { enabled: true, dlpFailureMode: 'fail_open', attachmentLargeInputPolicy: 'fail_closed' };
    const res = await dispatch({ method: 'PUT', url: '/org1', body: { enabled: true, dlpFailureMode: 'fail_closed' } });
    assert.equal(res.statusCode, 200);
    assert.equal(rows[ORG_KEY].dlpFailureMode, 'fail_closed');
    assert.equal(rows[ORG_KEY].piiFailureMode, 'fail_open');
    assert.equal(rows[ORG_KEY].attachmentLargeInputPolicy, 'fail_closed');
});

test('exception diffs are recorded only after publishing an effective change', async () => {
    const get = () => dispatch({ method: 'GET', url: '/org1' });
    const put = async body => dispatch({ method: 'PUT', url: '/org1', body });
    const audit = () => logLines.filter(line => line.includes('app exception changed'));
    logLines.length = 0;
    const active = (await get()).body;
    const paused = await put({ enabled: false, revision: active.revision });
    assert.equal(paused.statusCode, 200);
    const staged = await put({ enabled: false, revision: paused.body.config.revision,
        toolPiiPolicy: { external: { blockCategories: ['Email'], appExemptions: { outlook: ['Email'] } } } });
    assert.equal(staged.statusCode, 200);
    assert.deepEqual(audit(), []); // Stage only.
    const rejected = await put({ enabled: true, revision: paused.body.config.revision });
    assert.equal(rejected.statusCode, 409);
    assert.deepEqual(audit(), []);
    const activated = await put({ enabled: true, revision: staged.body.config.revision });
    assert.equal(activated.statusCode, 200, JSON.stringify(activated.body));
    assert.deepEqual(audit(), ['[OrgPrivacyShield] app exception changed org=org1 by=u1 class=external app=outlook added=Email removed=-']);
    await put({ enabled: true, revision: activated.body.config.revision });
    assert.equal(audit().length, 1);
});
