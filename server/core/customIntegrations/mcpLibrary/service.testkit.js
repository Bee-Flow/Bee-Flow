'use strict';
/** The stores, remote and call log of the library's in-memory admin tests. */
const realClient = require('../customMcpClient');
const clone = (x) => (x == null ? x : structuredClone(x));

function makeWorld({ ORG, OTHER_ORG, KEY, NEW_KEY, REMOTE_TOOLS }) {
    const world = {
        policy: { remote: 'official', allowedHosts: [] },
        builder: false,
        rows: new Map(),
        connections: new Map(),
        grants: [],
        orgLists: { [ORG]: ['gmail'], [OTHER_ORG]: ['custom:someone-else'] },
        groups: [
            { id: 'g1', name: 'Finance', organizationId: ORG, granted_capabilities: [] },
            { id: 'g2', name: 'Sales', organizationId: ORG, granted_capabilities: ['gmail'] },
            { id: 'gx', name: 'Elsewhere', organizationId: OTHER_ORG, granted_capabilities: [] },
        ],
        // What the remote server lists, and the keys it accepts (null: no key needed).
        remote: { tools: clone(REMOTE_TOOLS), keys: new Set([KEY, NEW_KEY]), error: null },
        mcpServers: [
            { id: 'srv1', name: 'Files', enabled: true, transport: 'stdio', tools_cache: [{ name: 'read' }] },
            { id: 'srv2', name: 'Paid', enabled: true, transport: 'http', tools_cache: [] },
            { id: 'off1', name: 'Off', enabled: false },
        ],
        orgAvailable: ['mcp:srv1'],
        log: [],
        audits: [],
        failOn: new Set(), // one-shot failures by call name
        seq: 0,
    };
    const rec = (what, ...args) => {
        world.log.push([what, ...args]);
        if (world.failOn.has(what)) {
            world.failOn.delete(what);
            throw new Error(`boom: ${what}`);
        }
    };
    const pub = (c) => { const { secret: _secret, ...rest } = c; return clone(rest); };
    const row = (id) => world.rows.get(id);

    world.store = {
        resolveOrgId: (o) => (o && String(o).trim()) || '__default_org__',
        createIntegration: async (p) => {
            rec('createIntegration', clone(p));
            const n = ++world.seq;
            const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
            const r = {
                id, orgId: p.orgId, slug: `abcd${String(n).padStart(4, '0')}`, kind: p.kind, name: p.name,
                description: p.description || null, status: 'draft', definition: {}, definitionVersion: 0,
                activatedDefinition: null, toolsCache: [], allowWrites: false, lendMode: null,
                createdBy: p.createdBy, activatedBy: null, activatedAt: null, createdAt: '2026-10-01T00:00:00.000Z',
            };
            world.rows.set(id, r);
            return clone(r);
        },
        saveDefinition: async (id, definition, userId, opts) => {
            rec('saveDefinition', id, clone(definition), userId, clone(opts));
            const r = row(id);
            if (!r) return null;
            r.definition = clone(definition);
            r.definitionVersion++;
            return clone(r);
        },
        activate: async (id, p) => {
            rec('activate', id, clone(p));
            const r = row(id);
            if (!r) return null;
            Object.assign(r, {
                status: 'active', activatedDefinition: clone(p.definition || r.definition), toolsCache: clone(p.toolsCache),
                allowWrites: p.allowWrites === true, lendMode: p.lendMode, activatedBy: p.userId, activatedAt: '2026-10-01T00:00:01.000Z',
            });
            return clone(r);
        },
        deactivate: async (id) => { rec('deactivate', id); const r = row(id); if (!r) return false; r.status = 'disabled'; return true; },
        getById: async (id) => { rec('getById', id); return clone(row(id)) || null; },
        deleteIntegration: async (id) => {
            rec('deleteIntegration', id);
            const r = row(id);
            if (!r || r.status === 'active') return false; // the real store refuses an active row
            world.rows.delete(id);
            return true;
        },
        listForOrg: async (orgId) => [...world.rows.values()].filter(r => r.orgId === orgId).map(clone),
        listActiveForOrg: async (orgId) => [...world.rows.values()].filter(r => r.orgId === orgId && r.status === 'active').map(clone),
    };

    world.connStore = {
        listGrants: async ({ orgId }) => world.grants
            .filter(g => g.org_id === orgId && !g.revoked_at && world.connections.has(g.connection_id)) // JOIN on the connection
            .map(g => ({ ...clone(g), provider: world.connections.get(g.connection_id).provider })),
        getDefaultConnection: async (userId, provider) => {
            const c = [...world.connections.values()].find(x => x.ownerUserId === userId && x.provider === provider && x.isDefault);
            return c ? pub(c) : null;
        },
        listConnectionsForUser: async (userId, provider) => [...world.connections.values()]
            .filter(x => x.ownerUserId === userId && (!provider || x.provider === provider)).map(pub),
        getConnectionWithSecret: async (id) => clone(world.connections.get(id)) || null,
        createConnection: async (p) => {
            rec('createConnection', clone(p));
            const id = `conn-${++world.seq}`;
            const c = {
                id, ownerUserId: p.ownerUserId, orgId: p.orgId, provider: p.provider, label: p.label, kind: p.kind,
                secret: clone(p.secretObject), secretMeta: clone(p.secretMeta), isDefault: !!p.makeDefault, status: 'active',
            };
            world.connections.set(id, c);
            return pub(c);
        },
        updateConnectionSecret: async (id, secretObject, secretMeta) => {
            rec('updateConnectionSecret', id, clone(secretObject), clone(secretMeta));
            const c = world.connections.get(id);
            if (!c) return false;
            c.secret = clone(secretObject);
            if (secretMeta !== null && secretMeta !== undefined) c.secretMeta = clone(secretMeta);
            return true;
        },
        shareConnection: async (p) => {
            rec('shareConnection', clone(p));
            const c = world.connections.get(p.connectionId);
            const g = {
                id: `grant-${++world.seq}`, connection_id: p.connectionId, grantee_type: p.granteeType, grantee_id: p.granteeId,
                grantor_user_id: p.grantorUserId, org_id: c.orgId, revoked_at: null,
            };
            world.grants.push(g);
            return clone(g);
        },
        revokeGrant: async (id) => {
            rec('revokeGrant', id);
            const g = world.grants.find(x => x.id === id && !x.revoked_at);
            if (!g) return false;
            g.revoked_at = '2026-10-01T00:00:02.000Z';
            return true;
        },
        deleteConnectionsForProvider: async (p) => {
            rec('deleteConnectionsForProvider', clone(p));
            let n = 0;
            for (const [id, c] of world.connections) {
                if (c.provider === p.provider && c.orgId === p.orgId) { world.connections.delete(id); n++; }
            }
            return n;
        },
        deleteConnection: async (id) => { rec('deleteConnection', id); return world.connections.delete(id); },
    };

    world.userStore = {
        getUser: async (id) => ({ id, organizationId: ORG }),
        getAllGroups: async () => clone(world.groups),
        getOrgEnabledIntegrations: async (orgId) => [...(world.orgLists[orgId] || [])],
        setOrgEnabledIntegrations: async (orgId, list) => {
            rec('setOrgEnabledIntegrations', orgId, [...list]);
            world.orgLists[orgId] = [...list];
            return true;
        },
        updateGroup: async (id, patch) => {
            rec('updateGroup', id, clone(patch));
            const g = world.groups.find(x => x.id === id);
            if (!g) return false;
            g.granted_capabilities = [...patch.grantedCapabilities];
            return true;
        },
        logAccessAudit: async (...args) => { rec('logAccessAudit', ...clone(args)); world.audits.push(clone(args)); },
    };

    world.mcpStore = {
        listServers: async () => clone(world.mcpServers),
        getServer: async (id) => clone(world.mcpServers.find(s => s.id === id)) || null,
    };

    world.entitlements = {
        registry: { invalidateCustomIntegrationCache: (orgId) => { rec('invalidateCustomIntegrationCache', orgId); } },
        invalidateForOrg: async (orgId) => { rec('invalidateForOrg', orgId); },
        resolveEntitlements: async (args) => {
            rec('resolveEntitlements', { userId: args.userId, orgId: args.orgId });
            return { orgAvailable: { integration: [...world.orgAvailable] }, effective: { integration: [] } };
        },
    };

    world.mcpClient = {
        discoverTools: async (probe, { secretObject } = {}) => {
            rec('discoverTools', clone(probe), clone(secretObject));
            if (world.remote.error) throw world.remote.error;
            const mcp = probe.definition.mcp;
            if (mcp.authStyle !== 'none' && world.remote.keys) {
                const value = secretObject ? Object.values(secretObject)[0] : null;
                if (!value || !world.remote.keys.has(value)) {
                    throw new Error('Error POSTing to endpoint (HTTP 401): {"message":"Bad credentials"}');
                }
            }
            return realClient.normalizeAndFilterTools(clone(world.remote.tools), Array.isArray(mcp.toolAllowList) ? mcp.toolAllowList : null);
        },
        closeIntegration: async (id) => { rec('closeIntegration', id); },
        normalizeAndFilterTools: realClient.normalizeAndFilterTools,
    };

    world.configStore = { getConfig: async (key) => (key === 'mcp_org_policy' ? clone(world.policy) : null) };

    // Small readers for assertions.
    world.calls = (what) => world.log.filter(e => e[0] === what).map(e => e.slice(1));
    world.names = () => world.log.map(e => e[0]);
    world.indexOf = (what) => world.log.findIndex(e => e[0] === what);
    world.group = (id) => world.groups.find(g => g.id === id);
    world.providerConnections = (provider) => [...world.connections.values()].filter(c => c.provider === provider);
    world.reset = () => { world.log.length = 0; };
    return world;
}

module.exports = { makeWorld };
