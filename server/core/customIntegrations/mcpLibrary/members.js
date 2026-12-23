// @typecheck noImplicitAny
/**
 * The member side of the organisation MCP library: the servers a person may
 * use and their own keys where needed (Settings → Connections).
 *
 * A member only ever sees servers of their own organisation that they are
 * entitled to (the same capability check the runtime makes), and only ever
 * writes their OWN connection. The key is tried against the server before it
 * is stored, and stored bound to the server's origin (customMcpClient refuses
 * a key bound elsewhere).
 */

const { HttpError } = require('../../http/errors');
const { loadRunGate, isLibraryRow, runningDefinition } = require('./gate');
const def = require('./definition');
const credentials = require('./credentials');
const { authOfRow, libraryDefinition, sharedGrantFor, listOrgGrants, providerOf, capIdOf } = require('./service');

const deps = require('./deps');
const { fallback } = require('../../../utils/bestEffort');
const { sessionUser } = require('../../http/sessionUser');

const store = () => deps.store();
const connStore = () => deps.connStore();
const userStore = () => deps.userStore();
const entitlements = () => deps.entitlements();
const mcpClient = () => deps.mcpClient();

/**
 * @typedef {{ userId: string, orgId: string | null, effective: Set<string> }} MemberContext
 */

/**
 * @param {import('express').Request} req
 * @returns {Promise<MemberContext>}
 */
async function memberContext(req) {
    const userId = sessionUser(req).id;
    const user = await userStore().getUser(userId);
    const orgId = user && user.organizationId;
    if (!orgId) return { userId, orgId: null, effective: new Set() };
    let effective = new Set();
    try {
        const snap = await entitlements().resolveEntitlements({ userId, orgId, session: req.session, req });
        effective = new Set((snap.effective && snap.effective.integration) || []);
    } catch (err) { fallback('core/customIntegrations/mcpLibrary/members:memberContext', err); /* nothing is usable when the resolver is down */ }
    return { userId, orgId, effective };
}

/**
 * Members only see and connect to the approved, activated snapshot.
 * @param {MemberContext} ctx
 */
async function usableRows(ctx) {
    if (!ctx.orgId) return [];
    const gate = await loadRunGate();
    const rows = await store().listActiveForOrg(ctx.orgId);
    return (rows || []).filter(r => r.orgId === ctx.orgId && r.status === 'active' && isLibraryRow(r)
        && gate.isRunnable(r)
        && ctx.effective.has(capIdOf(r.id)))
        .map(row => ({ ...row, definition: runningDefinition(row) }));
}

/** @param {import('express').Request} req */
async function listForMember(req) {
    const ctx = await memberContext(req);
    const rows = await usableRows(ctx);
    if (rows.length === 0) return { servers: /** @type {never[]} */ ([]) };
    const grants = rows.some(row => authOfRow(row).authStyle !== 'none') ? await listOrgGrants(ctx.orgId) : [];
    const richVisuals = await require('../../conversation/richVisualsSetting.mts').richVisualsEnabled(ctx.orgId, deps.configStore());
    const cs = connStore();
    const { getCatalogEntry } = require('./catalog');
    const servers = [];
    const available = [];
    for (const row of rows) {
        const d = libraryDefinition(row);
        const auth = authOfRow(row);
        const entry = d.meta?.catalogId ? getCatalogEntry(d.meta.catalogId) : null;
        const views = (d.mcp.discoveredTools || []).filter(t => t.hasApp && d.mcp.toolAllowList?.includes(t.name));
        const info = {
            id: row.id, name: row.name, description: row.description || '', catalogId: entry?.id || null,
            ...(entry?.docsUrl && { docsUrl: entry.docsUrl }),
            ...(views.length && { hasApps: true, richVisuals, appActions: views.map(t => t.name) }),
        };
        if (auth.authStyle === 'none') {
            available.push(info);
            continue;
        }
        const shared = sharedGrantFor(grants, row.id);
        const own = await cs.getDefaultConnection(ctx.userId, providerOf(row.id)).catch((e) => fallback('core/customIntegrations/mcpLibrary/members:listForMember', e, null));
        // The admin who lent the org its key holds that key as a connection
        // of their own; it is the organisation's key, not "theirs".
        const personal = own && own.status === 'active' && own.kind === 'mcp' && own.orgId === ctx.orgId
            && (!auth.signIn || own.secretMeta?.mcpAccount === auth.signIn)
            && (!shared || own.id !== shared.connection_id);
        const cred = entry && entry.auth && entry.auth.credential;
        /** @type {string | null} */
        let host = null;
        try { host = new URL(d.mcp.url).hostname; } catch (err) { fallback('core/customIntegrations/mcpLibrary/members:listForMember#2', err); /* unknown */ }
        servers.push({
            ...info,
            ...(auth.signIn && { signIn: true, signInAvailable: !!require('./oauth.mts').metadataDocument(auth.signIn) }),
            host,
            credential: {
                label: auth.credential ? auth.credential.label : 'Key',
                help: cred ? cred.help || null : null,
                helpUrl: cred ? cred.helpUrl || null : null,
            },
            sharedKey: !!shared,
            connected: !!personal,
        });
    }
    // Keep 'servers' as the list that needs a key for older clients.
    return { servers, ...(available.length && { available }) };
}

/**
 * @param {MemberContext} ctx
 * @param {string} id
 */
async function loadMemberRow(ctx, id, needsKey = true) {
    const rows = await usableRows(ctx);
    const row = rows.find(r => r.id === id && (!needsKey || authOfRow(r).authStyle !== 'none'));
    // Not yours, not running, not entitled, or no key: all look the same.
    if (!row) throw new HttpError(404, 'not_found', 'Not found');
    return row;
}

/**
 * @param {import('express').Request} req
 * @param {string} id
 * @param {string | undefined} value
 * @param {import('./oauth.mts').Account} [login]
 */
async function saveOwnCredential(req, id, value, login) {
    def.checkCredentialValue(value);
    const ctx = await memberContext(req);
    const row = await loadMemberRow(ctx, id);
    const auth = authOfRow(row);
    const url = libraryDefinition(row).mcp.url;
    const values = credentials.forSetup(auth, value, login, url);
    if (!values) throw new HttpError(400, 'credential_required', 'Enter your key.');
    await def.discover({ url, auth, secretObject: values });
    // "My key" is personal. When the caller is the admin who lent the org its
    // shared key, their default connection IS that shared key: updating it in
    // place would quietly replace the whole organisation's key. Write a
    // connection of their own instead; the lend grant keeps pointing at the
    // shared one, and their own (now default) one wins for their requests.
    const shared = sharedGrantFor(await listOrgGrants(ctx.orgId), row.id);
    const cs = connStore();
    const provider = providerOf(row.id);
    const mine = ((await cs.listConnectionsForUser(ctx.userId, provider)) || [])
        .filter(c => c.kind === 'mcp' && c.orgId === row.orgId && (!shared || c.id !== shared.connection_id));
    const { secretMeta, secretObject } = credentials.forStorage(auth, url, values, login);
    if (mine.length > 0) {
        await cs.updateConnectionSecret(mine[0].id, secretObject, secretMeta);
        if (!mine[0].isDefault) await cs.setDefault(mine[0].id);
    } else {
        await cs.createConnection({
            ownerUserId: ctx.userId, orgId: row.orgId, provider, label: row.name, kind: 'mcp',
            secretObject, secretMeta, makeDefault: true, mirror: false,
        });
    }
    await mcpClient().closeIntegration(row.id);
    return { connected: true };
}

/**
 * @param {import('express').Request} req
 * @param {string} id
 */
async function deleteOwnCredential(req, id) {
    const ctx = await memberContext(req);
    const row = await loadMemberRow(ctx, id);
    const cs = connStore();
    // The organisation's shared key is a connection of the admin who added
    // it. Removing "my key" must not quietly take the whole org's key with it.
    const shared = sharedGrantFor(await listOrgGrants(ctx.orgId), row.id);
    const mine = ((await cs.listConnectionsForUser(ctx.userId, providerOf(row.id))) || [])
        .filter(c => c.kind === 'mcp' && c.orgId === row.orgId);
    const removable = mine.filter(c => !shared || c.id !== shared.connection_id);
    if (mine.length > 0 && removable.length === 0) {
        throw new HttpError(409, 'shared_key', 'This is the key your organisation shares. Change it in the MCP library.');
    }
    for (const c of removable) await cs.deleteConnection(c.id);
    await mcpClient().closeIntegration(row.id);
    return { connected: false };
}

/** Derive the service from the same entitlement-checked row used for
 * connecting. Never forward the member's key, host or custom service name.
 * @param {import('express').Request} req
 * @param {string} id
 */
async function memberService(req, id) {
    const ctx = await memberContext(req);
    const row = await loadMemberRow(ctx, id, false);
    const catalogId = libraryDefinition(row).meta?.catalogId;
    const entry = catalogId ? require('./catalog').getCatalogEntry(catalogId) : null;
    return { userId: ctx.userId, orgId: /** @type {string} */ (ctx.orgId), entry, endpoint: libraryDefinition(row).mcp.url };
}

/** @param {import('express').Request} req @param {string} id */
async function memberGuideContext(req, id) {
    const { userId, orgId, entry } = await memberService(req, id);
    return { userId, orgId, entry, member: true };
}

module.exports = { listForMember, saveOwnCredential, deleteOwnCredential, memberGuideContext, memberService };
