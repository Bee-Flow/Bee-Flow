/**
 * routes/orgAppGoLive.mts over a real Express app (routeHarness): the organisation's minimum check
 * policy for apps, readable by members, set by admins, and every change audited with a lowering
 * flagged.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/orgAppGoLive.test.js
 */

'use strict';

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { serve } = require('../testUtils/routeHarness');
const { makeOrgAppGoLiveRouter } = require('./orgAppGoLive.mts');

const people = {
    admin: { id: 'ada', organizationId: 'acme', orgRole: 'org_admin' },
    member: { id: 'ben', organizationId: 'acme' },
    stranger: { id: 'cy', organizationId: 'other' },
};

let saved;
let audits;
const app = serve('/api/org-app-golive', makeOrgAppGoLiveRouter({
    requireAuth: function requireAuth(req, res, next) {
        return req.session?.isAuthenticated ? next() : res.status(401).json({ error: 'Unauthenticated' });
    },
    resolveUserOrgIds: async (req) => new Set([req.session.user.organizationId]),
    isOrgAdmin: async (req, orgId) => req.session.user.orgRole === 'org_admin' && req.session.user.organizationId === orgId,
    config: {
        getConfig: async (k) => saved[k] ?? null,
        setConfig: async (k, v) => { saved[k] = v; },
    },
    audit: async (change) => { audits.push(change); },
}), { user: people.member });

after(() => app.close());
beforeEach(() => { saved = {}; audits = []; });

const PATH = '/api/org-app-golive/acme';

test('reading: 401 without a session, 403 for a stranger, no minimum for a member of an org that never chose', async () => {
    const statuses = [];
    for (const user of [null, people.stranger]) statuses.push((await app.call('GET', PATH, { user })).status);
    assert.deepStrictEqual(statuses, [401, 403]);
    const r = await app.call('GET', PATH);
    assert.deepStrictEqual([r.status, r.body], [200, { minimum: null, updatedAt: null, updatedBy: null }]);
});

test('a member cannot set the minimum; an admin raises it and the change is audited, not as a lowering', async () => {
    assert.strictEqual((await app.call('PUT', PATH, { body: { minimum: 'block' } })).status, 403);
    assert.deepStrictEqual([saved, audits], [{}, []]);
    const r = await app.call('PUT', PATH, { user: people.admin, body: { minimum: 'block' } });
    assert.deepStrictEqual([r.status, r.body.minimum, r.body.updatedBy], [200, 'block', 'ada']);
    assert.deepStrictEqual(audits, [{ orgId: 'acme', by: 'ada', from: null, to: 'block', lowered: false }]);
    assert.strictEqual((await app.call('GET', PATH)).body.minimum, 'block');
});

test('lowering the minimum is audited as a lowering; saving the same word again records nothing', async () => {
    await app.call('PUT', PATH, { user: people.admin, body: { minimum: 'block' } });
    await app.call('PUT', PATH, { user: people.admin, body: { minimum: 'warn' } });
    await app.call('PUT', PATH, { user: people.admin, body: { minimum: 'warn' } });
    assert.deepStrictEqual(audits.map((a) => [a.from, a.to, a.lowered]), [[null, 'block', false], ['block', 'warn', true]]);
});

test('a closed body: an unknown word or an extra key is a 400 and stores nothing', async () => {
    const statuses = [];
    for (const body of [{ minimum: 'strict' }, {}, { minimum: 'warn', also: 1 }]) statuses.push((await app.call('PUT', PATH, { user: people.admin, body })).status);
    assert.deepStrictEqual(statuses, [400, 400, 400]);
    assert.deepStrictEqual(saved, {});
});
