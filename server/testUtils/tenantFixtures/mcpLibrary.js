// @typecheck strict
'use strict';

/**
 * Give org B a real, activated sign-in service without contacting a provider.
 * The owner can disconnect idempotently. Every other operation must check
 * the installation's organisation before requesting guidance or credentials.
 * @type {import('../tenantFixtures').TenantFixture[]}
 */
const FIXTURES = [{
    kind: 'mcpLibrary',
    mount: '/api/mcp-library',
    router: () => require('../../routes/mcpLibrary'),
    orgAdminCaller: true,
    create: async ({ orgId, userId }) => {
        const store = require('../../stores/orgCustomIntegrationStore');
        const { resolveTarget, buildDefinition } = require('../../core/customIntegrations/mcpLibrary/definition');
        const { applyAccess } = require('../../core/customIntegrations/mcpLibrary/access');
        const { capIdOf } = require('../../core/customIntegrations/mcpLibrary/service');
        const target = resolveTarget({ catalogId: 'notion_cloud' });
        const definition = buildDefinition({ ...target, discoveredTools: [], toolAllowList: [] });
        const row = await store.createIntegration({ orgId, createdBy: userId, name: 'Team notes', kind: 'mcp_remote' });
        if (!row) throw new Error('Missing MCP installation');
        await store.saveDefinition(row.id, definition, userId);
        await store.activate(row.id, { definition, lendMode: 'byo', userId });
        await applyAccess(orgId, capIdOf(row.id), { mode: 'everyone' });
        require('../../core/entitlements/capabilityRegistry').invalidateCustomIntegrationCache(orgId);
        return row.id;
    },
    routes: [
        'DELETE /api/mcp-library/me/:id/credential',
        'PUT /api/mcp-library/me/:id/credential',
        'POST /api/mcp-library/me/:id/guide',
        'POST /api/mcp-library/me/:id/oauth/start',
        'PATCH /api/mcp-library/org/servers/:id',
        'POST /api/mcp-library/org/servers/:id/refresh',
        'PUT /api/mcp-library/org/servers/:id/credential',
        'DELETE /api/mcp-library/org/servers/:id',
    ],
    bodies: {
        'PUT /api/mcp-library/me/:id/credential': { value: 'sample' },
        'POST /api/mcp-library/me/:id/guide': { topic: 'connect' },
        'PATCH /api/mcp-library/org/servers/:id': { enabled: false },
        'PUT /api/mcp-library/org/servers/:id/credential': { value: 'sample' },
    },
}];

module.exports = { FIXTURES };
