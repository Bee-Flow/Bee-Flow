// @typecheck
/**
 * GDPR-Art32-dlp-enabled — the configuration layer and the words it uses.
 *
 * Pins the regression where a fully configured shield PASSED but its details
 * said "DLP is partially enabled": the wording compared against three layers
 * after content moderation (the third) had been removed.
 *
 * Run: cd server && node --test compliance/checks/gdpr/art32-dlp-enabled.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { installResolveStub } = require('../../../testUtils/stubRequire');

const fx = { reads: 0, config: {}, events: { c: 3, blocked_events: 1, redacted_events: 2 }, aiCalls: 40 };

const restore = installResolveStub({
    '../../../db': {
        getOne: async (sql) => {
            fx.reads++;
            return /ai_usage_log/.test(sql) ? { c: fx.aiCalls } : { ...fx.events };
        },
    },
    '../../../stores/configStore': {
        getConfig: async (key) => fx.config[key] ?? null,
    },
});
const check = require('./art32-dlp-enabled');
test.after(restore);

test.beforeEach(() => {
    fx.config = { ai: { regexGuardrails: {
        rules: [{ id: 'r', name: 'Test', pattern: 'TEST' }],
        collections: [{ id: 'c1', ruleIds: ['r'] }],
    } } };
    fx.events = { c: 3, blocked_events: 1, redacted_events: 2 };
    fx.aiCalls = 40;
    fx.reads = 0;
});

test('both layers on: pass, and the details say so', async () => {
    fx.config.org_privacy_shield_org1 = { enabled: true, collectionIds: ['c1'] };
    const r = await check.evaluate('org1');
    assert.equal(r.status, 'pass');
    assert.match(r.details, /both enabled/);
    assert.doesNotMatch(r.details, /partially/);
});

test('one layer on: warn, naming the layer that is missing', async () => {
    fx.config.org_privacy_shield_org1 = { enabled: true };
    const r = await check.evaluate('org1');
    assert.equal(r.status, 'warn');
    assert.match(r.details, /partially enabled/);
    assert.match(r.details, /regex collection/);
    assert.doesNotMatch(r.details, /moderation/);
});

test('nothing on: fail', async () => {
    const r = await check.evaluate('org1');
    assert.equal(r.status, 'fail');
    assert.match(r.details, /No DLP protection active/);
});

test('configured but silent on real traffic: warn', async () => {
    fx.config.org_privacy_shield_org1 = { enabled: true, collectionIds: ['c1'] };
    fx.events = { c: 0, blocked_events: 0, redacted_events: 0 };
    const r = await check.evaluate('org1');
    assert.equal(r.status, 'warn');
    assert.match(r.details, /no guardrail events fired/);
});

test('saved settings alone cannot produce a pass', async () => {
    fx.config.org_privacy_shield_org1 = { enabled: false, collectionIds: ['c1'], piiDetectionCategories: ['Email'] };
    fx.config.ai.piiDetectionCategories = ['Email'];
    assert.equal((await check.evaluate('org1')).status, 'fail');
    fx.config.org_privacy_shield_org1 = { enabled: true, explicitPiiCategories: true, piiDetectionCategories: [], collectionIds: ['missing'] };
    assert.equal((await check.evaluate('org1')).status, 'fail');
    fx.config.org_privacy_shield_org1 = { enabled: true, piiDetectionAction: 'allow', collectionIds: ['c1'], scope: { userInput: false, agentOutput: false } };
    assert.equal((await check.evaluate('org1')).status, 'fail');
    fx.config.org_privacy_shield_org1 = { enabled: true, collectionIds: ['c1'] };
    fx.config.ai.regexGuardrails.rules = [];
    assert.equal((await check.evaluate('org1')).status, 'warn');
});

test('a stale library with no executable patterns cannot give the organisation a pass', async () => {
    fx.config.org_privacy_shield_org1 = { enabled: true, collectionIds: ['c1'] };
    for (const pattern of ['   ', '[']) {
        fx.config.ai.regexGuardrails.rules[0].pattern = pattern;
        assert.equal((await check.evaluate('org1')).status, 'warn');
    }
});

test('a removed custom type, an invalid type and an allow-only DLP policy are not input protection', async () => {
    const id = 'cdt_0123456789';
    const shield = { enabled: true, explicitPiiCategories: true, piiDetectionCategories: [id] };
    fx.config.org_privacy_shield_org1 = { ...shield };
    assert.equal((await check.evaluate('org1')).status, 'fail');
    fx.config.org_privacy_shield_org1 = { ...shield, customDataTypes: [{ id, legacy: true, status: 'invalid' }] };
    assert.equal((await check.evaluate('org1')).status, 'fail');
    fx.config.org_privacy_shield_org1 = { enabled: true, dlpEnabled: true, dlpMode: 'auto_allow' };
    assert.equal((await check.evaluate('org1')).status, 'fail');
    assert.equal(fx.reads, 0, 'there is no active layer to verify');
});

test('direct-only rules do not imply workspace-wide coverage', async () => {
    fx.config.ai.piiDetectionEnabled = true;
    fx.config.direct_chat_regex_guardrails = { enabled: true, collectionIds: ['c1'] };
    const r = await check.evaluate('org1');
    assert.equal(r.status, 'warn');
    assert.equal(r.evidence.regex_direct_only, true);
});

test('the three checks read each ledger once per run, with no reuse across organisations or runs', async () => {
    const { withRunReads } = require('../../lib/runReads.mts');
    const iso = require('../iso27001/a8-12-dlp');
    const efficacy = require('./art32-dlp-efficacy');
    fx.config.org_privacy_shield_org1 = { enabled: true, collectionIds: ['c1'] };
    const first = await withRunReads('org1', async () => {
        const first = await check.evaluate('org1');
        fx.events.c = 0;
        assert.equal((await iso.evaluate('org1')).status, 'pass');
        assert.equal((await efficacy.evaluate('org1')).status, 'pass');
        assert.equal((await check.evaluate('org2')).status, 'fail');
        return first;
    });
    assert.equal(first.status, 'pass');
    assert.equal(fx.reads, 2);
    assert.equal((await check.evaluate('org1')).status, 'warn');
    assert.equal(fx.reads, 4);
});
