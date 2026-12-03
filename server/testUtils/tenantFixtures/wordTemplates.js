// @typecheck strict
/**
 * Tenant-isolation fixtures: a Word template of user B in org B (routes/templates.js, mounted at /api/templates).
 * What a fixture is and how the matrix drives it is in testUtils/tenantFixtures.js, which puts these in its list.
 *
 * Every route reads the template under the caller's own user id, so a member of org A gets the 404 of an unknown id;
 * the owner opens it (the first route's 200).
 */

'use strict';

/** @type {import('../tenantFixtures').TenantFixture[]} */
const FIXTURES = [
    {
        kind: 'wordTemplate',
        mount: '/api/templates',
        router: () => require('../../routes/templates'),
        create: async ({ userId, index }) => {
            const templateStore = require('../../stores/templateStore');
            const template = await templateStore.createTemplate({
                userId, name: `Template ${index}`, fileName: `matrix-${index}.docx`, storageKey: `users/${userId}/templates/matrix-${index}.docx`, parameters: ['name'],
            });
            return template.id;
        },
        routes: [
            'GET /api/templates/:id', 'PUT /api/templates/:id', 'GET /api/templates/:id/download', 'POST /api/templates/:id/fill',
            'POST /api/templates/:id/fill-and-store', 'DELETE /api/templates/:id',
        ],
        bodies: {
            'PUT /api/templates/:id': { name: 'Taken over' },
            'POST /api/templates/:id/fill': { values: { name: 'x' } },
            'POST /api/templates/:id/fill-and-store': { values: { name: 'x' } },
        },
    },
];

module.exports = { FIXTURES };
