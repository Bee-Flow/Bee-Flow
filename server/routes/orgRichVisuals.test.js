/**
 * routes/orgRichVisuals.mts over a real Express app (routeHarness), gates and store injected, and the setting it
 * stores (core/conversation/richVisualsSetting.mts): off unless an admin saved a literal `enabled: true`.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/orgRichVisuals.test.js
 */

'use strict';

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { serve } = require('../testUtils/routeHarness');
const { makeOrgRichVisualsRouter } = require('./orgRichVisuals.mts');
const visuals = require('../core/conversation/richVisualsSetting.mts');

const people = {
    admin: { id: 'ada', organizationId: 'acme', orgRole: 'org_admin' },
    member: { id: 'ben', organizationId: 'acme' },
    stranger: { id: 'cy', organizationId: 'other' },
};

let saved;
let broken;
const backing = {
    getConfig: async (key) => { if (broken) throw new Error('store offline'); return saved[key] ?? null; },
    setConfig: async (key, value) => { saved[key] = value; },
};

const app = serve('/api/org-rich-visuals', makeOrgRichVisualsRouter({
    requireAuth: function requireAuth(req, res, next) {
        return req.session?.isAuthenticated ? next() : res.status(401).json({ error: 'Unauthenticated' });
    },
    resolveUserOrgIds: async (req) => new Set([req.session.user.organizationId]),
    isOrgAdmin: async (req, orgId) => req.session.user.orgRole === 'org_admin' && req.session.user.organizationId === orgId,
    store: {
        readRichVisuals: (orgId) => visuals.readRichVisuals(orgId, backing),
        saveRichVisuals: (orgId, on, by) => visuals.saveRichVisuals(orgId, on, by, backing),
    },
}), { user: people.member });

after(() => app.close());
beforeEach(() => { saved = {}; broken = false; visuals.forgetRichVisuals(); });

const PATH = '/api/org-rich-visuals/acme';

test('reading: 401 without a session, 403 for a stranger, off for a member of an org that never chose', async () => {
    const statuses = [];
    for (const user of [null, people.stranger]) statuses.push((await app.call('GET', PATH, { user })).status);
    assert.deepStrictEqual(statuses, [401, 403]);
    const r = await app.call('GET', PATH);
    assert.deepStrictEqual([r.status, r.body], [200, { enabled: false, configured: false }]);
});

test('switching: a member is refused and nothing is stored; an admin switches it on for the chat path too', async () => {
    assert.strictEqual((await app.call('PUT', PATH, { body: { enabled: true } })).status, 403);
    assert.deepStrictEqual(saved, {});
    const on = await app.call('PUT', PATH, { user: people.admin, body: { enabled: true } });
    assert.deepStrictEqual([on.status, on.body], [200, { enabled: true, configured: true }]);
    assert.strictEqual(await visuals.richVisualsEnabled('acme', backing), true);
});

test('a closed body: a string, a misspelling, nothing or an extra key is a 400 and stores nothing', async () => {
    const bodies = [{ enabled: 'true' }, { enable: true }, {}, { enabled: true, also: 1 }];
    const statuses = [];
    for (const body of bodies) statuses.push((await app.call('PUT', PATH, { user: people.admin, body })).status);
    assert.deepStrictEqual(statuses, bodies.map(() => 400));
    assert.deepStrictEqual(saved, {});
});

test('a store that fails: the screen gets a 503, the chat reads off and never throws', async () => {
    broken = true;
    assert.strictEqual((await app.call('GET', PATH)).status, 503);
    assert.strictEqual(await visuals.richVisualsEnabled('acme', backing), false);
    assert.strictEqual(await visuals.richVisualsEnabled(null, backing), false);
});

test('only a literal true is on', () => {
    assert.deepStrictEqual(visuals.normalizeRichVisuals({ enabled: 'true' }), { enabled: false, configured: true });
    assert.deepStrictEqual(visuals.normalizeRichVisuals(undefined), { enabled: false, configured: false });
    assert.strictEqual(visuals.normalizeRichVisuals({ enabled: true }).enabled, true);
});
