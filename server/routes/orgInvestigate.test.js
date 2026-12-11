/**
 * routes/orgInvestigate.mts over a real Express app (routeHarness), gates injected, the real settings use case
 * (usecases/ai/directChat/research/researchOrgLimits.mts) on a store in memory: only an admin of the organisation
 * reads or writes it, a closed body, and what is saved is what the next Investigate run of that organisation gets.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/orgInvestigate.test.js
 */

'use strict';

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { serve } = require('../testUtils/routeHarness');
const { makeOrgInvestigateRouter } = require('./orgInvestigate.mts');
const settings = require('../usecases/ai/directChat/research/researchOrgLimits.mts');
const { forgetResearchOverrides } = require('../core/llm/researchOrgOverrides.mts');

const people = {
    admin: { id: 'ada', organizationId: 'acme', orgRole: 'org_admin' },
    member: { id: 'ben', organizationId: 'acme' },
    otherAdmin: { id: 'cy', organizationId: 'other', orgRole: 'org_admin' },
};

let rows;
const store = {
    getConfig: async (key) => rows[key] ?? null,
    setConfig: async (key, value) => { rows[key] = value; },
};
const TIER_MAP = { fast: { modelId: 'm-fast' }, thinking: { modelId: 'm-think' } };
const deps = { store, tierMap: async () => TIER_MAP };

const app = serve('/api/org-investigate', makeOrgInvestigateRouter({
    requireAuth: function requireAuth(req, res, next) {
        return req.session?.isAuthenticated ? next() : res.status(401).json({ error: 'Unauthenticated' });
    },
    isOrgAdmin: async (req, orgId) => req.session.user.orgRole === 'org_admin' && req.session.user.organizationId === orgId,
    settings: {
        read: (orgId) => settings.orgResearchSettings(orgId, deps),
        save: (orgId, body, by) => settings.saveOrgResearchSettings(orgId, body, by, deps),
    },
}), { user: people.admin });

after(() => app.close());
beforeEach(() => { rows = {}; forgetResearchOverrides(); });

const PATH = '/api/org-investigate/acme';

test('only an admin of the organisation: 401 without a session, 403 for a member and for the admin of another', async () => {
    const statuses = [];
    for (const user of [null, people.member, people.otherAdmin]) {
        statuses.push((await app.call('GET', PATH, { user })).status);
        statuses.push((await app.call('PUT', PATH, { user, body: { numbers: { maxSteps: 1 } } })).status);
    }
    assert.deepStrictEqual(statuses, [401, 401, 403, 403, 403, 403]);
    assert.deepStrictEqual(rows, {});
});

test('the view: per field the org value, the instance value and the effective one, plus the tier choices', async () => {
    const r = await app.call('GET', PATH);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.configured, false);
    assert.deepStrictEqual(r.body.numbers.maxSteps, { org: null, instance: 5, effective: 5 });
    assert.deepStrictEqual(r.body.switches.review, { org: null, instance: true, effective: true });
    assert.deepStrictEqual(r.body.tiers.planner, { org: null, instance: 'fast', effective: 'fast' });
    assert.deepStrictEqual(r.body.tierOptions, [{ key: 'fast', label: null }, { key: 'thinking', label: null }]);
});

test('a save is clamped to the instance and reaches the next run of that organisation, not of another', async () => {
    const r = await app.call('PUT', PATH, { body: { numbers: { maxSteps: 50, parallel: 1 }, switches: { review: false }, tiers: { planner: 'thinking' } } });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body.numbers.maxSteps, { org: 5, instance: 5, effective: 5 });
    const mine = await settings.researchLimitsFor('acme', store);
    assert.deepStrictEqual([mine.parallel, mine.review, mine.tiers.planner], [1, false, 'thinking']);
    const theirs = await settings.researchLimitsFor('other', store);
    assert.deepStrictEqual([theirs.parallel, theirs.review, theirs.tiers.planner], [3, true, 'fast']);
});

test('a tier this organisation has no model for is a 400 and stores nothing', async () => {
    const r = await app.call('PUT', PATH, { body: { tiers: { writer: 'deep_thinking' } } });
    assert.deepStrictEqual([r.status, r.body.code], [400, 'research_tier_unknown']);
    assert.deepStrictEqual(rows, {});
});

test('a closed body: wrong types, negatives, fractions, unknown keys are a 400 and store nothing', async () => {
    const bodies = [
        { numbers: { maxSteps: '3' } }, { numbers: { maxSteps: -1 } }, { numbers: { maxSteps: 1.5 } },
        { numbers: { maxStep: 3 } }, { switches: { review: 'false' } }, { tiers: { boss: 'fast' } }, { also: 1 },
        { numbers: { toolResultChars: 10 } },
    ];
    const statuses = [];
    for (const body of bodies) statuses.push((await app.call('PUT', PATH, { body })).status);
    assert.deepStrictEqual(statuses, bodies.map(() => 400));
    assert.deepStrictEqual(rows, {});
});

test('a reset: an empty body puts every field back on the instance value', async () => {
    await app.call('PUT', PATH, { body: { numbers: { maxSteps: 2 } } });
    const r = await app.call('PUT', PATH, { body: {} });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body.numbers.maxSteps, { org: null, instance: 5, effective: 5 });
    assert.strictEqual((await settings.researchLimitsFor('acme', store)).maxSteps, 5);
});
