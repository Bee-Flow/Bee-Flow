// @typecheck
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { serve } = require('../testUtils/routeHarness');
const { usePglitePool } = require('../testUtils/pglitePool');
const { close } = usePglitePool();
const adminPath = '/api/admin/server-settings';
const admin = serve(adminPath, require('./admin/serverSettings'));
const api = serve('/mcp', require('./mcpEndpoints'), { user: null });
test.after(async () => {
    await api.close();
    await admin.close();
    await close();
});

test('live switches isolate each MCP server and its token checks without remounting', async t => {
    // PGlite has one connection. Finish the user schema before the first settings write.
    await require('../stores/userStore').initDB();
    t.mock.method(require('../stores/user/audit'), 'logAccessAudit', async () => {});
    const user = { id: 'operator', role: 'admin' };
    const paths = {
        '/mcp': 'INTEGRATIONS_MCP_ENABLED',
        '/mcp/studio': 'STUDIO_MCP_ENABLED',
        '/mcp/automations': 'AUTOMATION_MCP_ENABLED',
        '/mcp/cms': 'CMS_MCP_ENABLED',
    };
    let revision = 0;
    for (const active of [...Object.keys(paths), 'none']) {
        const changes = Object.entries(paths).map(([path, name]) => ({ name, value: Number(path === active) }));
        const body = { revision, changes };
        const denied = await admin.call('PATCH', adminPath, { user: { id: 'member', role: 'org_admin' }, body });
        assert.equal(denied.status, 403);
        const saved = await admin.call('PATCH', adminPath, { user, body });
        assert.equal(saved.status, 200);
        revision = saved.body.revision;
        for (const path of Object.keys(paths)) {
            for (const method of ['GET', 'POST']) {
                const response = await api.call(method, path, { body: method === 'POST' ? {} : undefined });
                assert.equal(response.status, path === active ? 401 : 404, method + ' ' + path + ' with ' + active);
            }
        }
        if (active !== '/mcp/cms') assert.equal((await api.call('PUT', '/mcp/cms/upload/test')).status, 404);
    }
});
