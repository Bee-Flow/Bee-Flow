// @typecheck strict
/**
 * Tenant-isolation fixtures: a problem report of org B (routes/feedback.js, mounted at /api/feedback), with an
 * attached conversation. What a fixture is and how the matrix drives it is in testUtils/tenantFixtures.js, which
 * puts these in its list.
 *
 * The report routes are the administrators' (requireOwnOrgAdmin): the owner of the fixture is made org B's admin,
 * so the first route answers 200 for them. A member of org A gets the 403 of the admin gate; the admin of org A, a
 * plain member of a group of org B, reads their own organisation, where the id is a 404.
 */

'use strict';

const { makeOwnerOrgAdmin } = require('./organisation');

/** @type {import('../tenantFixtures').TenantFixture[]} */
const FIXTURES = [
    {
        kind: 'problemReport',
        mount: '/api/feedback',
        router: () => require('../../routes/feedback'),
        create: async ({ orgId, userId }) => {
            await makeOwnerOrgAdmin(userId);
            const { problemReports } = require('../../stores/problemReportStore.mts');
            const { id } = await problemReports().create({
                organizationId: orgId, userId, comment: 'A report that must not be read from another organisation.',
                snapshot: JSON.stringify([{ role: 'user', content: 'Hello', timestamp: null }]), context: {},
            });
            return id;
        },
        routes: ['GET /api/feedback/reports/:id/conversation', 'PATCH /api/feedback/reports/:id'],
        bodies: { 'PATCH /api/feedback/reports/:id': { status: 'solved' } },
        orgAdminCaller: true,
    },
];

module.exports = { FIXTURES };
