// @typecheck strict
/**
 * MCP library API — mounted at /api/mcp-library.
 *
 *   /org/*      organisation admins: their organisation's library
 *               (requirePrimaryOrgAdmin: an org admin of the caller's OWN
 *               organisation, never one reached through a group elsewhere)
 *               plus the MCP marketplace licence.
 *   /me/*       any member: the servers they may use that need a key, and
 *               their own key for each.
 *   /policy     the server administrator: what organisation admins may
 *               install (core/customIntegrations/mcpLibrary/policy.js).
 *
 * The server-wide servers themselves (installed by the server administrator,
 * possibly running on this host) keep their own API under /ai/mcp-servers.
 * Nothing here can start a process: organisation libraries are remote-only.
 *
 * Bodies are closed zod schemas, so a key this API does not know is refused
 * by name rather than ignored. Everything that connects to a remote server
 * (probe, install, refresh, a new key) is rate-limited per user.
 */

const express = require('express');
const { z, typeError } = require('../utils/zod');
const { worded } = require('../core/http/schemaParts');
const { validate } = require('../core/http/validate');
const { HttpError } = require('../core/http/errors');
const { perUserRateLimit } = require('../utils/perUserRateLimit');
const { requireAuth, requireSuperAdmin, requirePrimaryOrgAdmin, requireActiveOrgForMutations, isSuperAdmin } = require('../auth/permissions');
const { requireFeature } = require('../license/middleware');
const service = require('../core/customIntegrations/mcpLibrary/service');
const members = require('../core/customIntegrations/mcpLibrary/members');
const policyModule = require('../core/customIntegrations/mcpLibrary/policy');
const { bestEffort } = require('../utils/bestEffort');
const { sessionUser } = require('../core/http/sessionUser');
const { GUIDE_TOPICS, GUIDE_PROBLEMS, QUESTION_LIMIT } = require('../shared/mcp/guide.mts');
const setup = require('../usecases/mcpSetup/guide.mts');
const oauth = require('../core/customIntegrations/mcpLibrary/oauth.mts');
const signIn = require('./mcpLibrarySignIn');

const router = express.Router();

// A suspended organisation can read its library but not change it.
router.use(requireActiveOrgForMutations());

// Connecting out is the expensive and the abusable part: one probe is one
// outbound session to a host the caller picked.
const connectLimit = perUserRateLimit({ windowMs: 60_000, max: 12, name: 'mcp-library-connect' });
const guideLimit = perUserRateLimit({ windowMs: 60_000, max: 8, name: 'mcp-library-guide' });

// ── Schemas ─────────────────────────────────────────────────────────

/** @template {import('zod').ZodRawShape} S @param {S} shape
 */
const bodyOf = (shape) => z.preprocess((v) => (v === undefined || v === null ? {} : v), z.object(shape).strict());

const CATALOG_ID = worded('catalogId is a library id.').regex(/^[a-z0-9_]{2,40}$/, 'catalogId is a library id.');
const URL_TEXT = 'url is an https address.';
const Url = worded(URL_TEXT).trim().min(1, URL_TEXT).max(2048, 'That address is too long.');
const Credential = worded('The key must be text.').max(4096, 'The key is at most 4096 characters.');
const FlowId = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const Auth = z.object({
    style: z.enum(['none', 'bearer', 'header'], { error: () => 'Authentication is none, bearer or header.' }),
    header: worded('header is a header name.').max(64).optional(),
}).strict();
const ToolList = z.array(worded('A tool name must be text.').min(1).max(128), { error: typeError({ invalid: 'tools is a list of tool names.' }) }).max(100, 'At most 100 tools.');
const Access = z.object({
    mode: z.enum(['everyone', 'groups'], { error: () => "access.mode is 'everyone' or 'groups'." }),
    groupIds: z.array(worded('A group id must be text.').min(1).max(200)).max(200).optional(),
}).strict();

const ProbeBody = z.object({
    catalogId: CATALOG_ID.optional(),
    flowId: FlowId.optional(),
    url: Url.optional(),
    auth: Auth.optional(),
    credential: Credential.optional(),
}).strict().refine(b => b.catalogId || b.url, { message: 'Pick a server from the library or enter an address.' });

const InstallBody = z.object({
    catalogId: CATALOG_ID.optional(),
    flowId: FlowId.optional(),
    url: Url.optional(),
    auth: Auth.optional(),
    name: worded('name must be text.').trim().max(120, 'A name is at most 120 characters.').optional(),
    description: worded('description must be text.').max(500, 'A description is at most 500 characters.').optional(),
    credential: Credential.optional(),
    credentialMode: z.enum(['shared', 'personal'], { error: () => "credentialMode is 'shared' or 'personal'." }).default('personal'),
    tools: ToolList.optional(),
    review: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    access: Access.prefault({ mode: 'everyone' }),
}).strict().refine(b => b.catalogId || b.url, { message: 'Pick a server from the library or enter an address.' });

const UpdateBody = z.object({
    enabled: z.boolean({ error: typeError({ invalid: 'enabled is true or false.' }) }).optional(),
    tools: ToolList.optional(),
    access: Access.optional(),
    credentialMode: z.literal('personal', { error: () => "Only 'personal' can be set here; a shared key is set with PUT …/credential." }).optional(),
}).strict();

const CredentialBody = z.object({ value: Credential.min(1, 'Enter the key.') }).strict();
const FlowBody = z.object({ flowId: FlowId }).strict();
const MemberCredentialBody = z.union([CredentialBody, FlowBody]);
const Count = z.number().int().min(0).max(100);
const Help = {
    locale: z.string().regex(/^[a-z]{2,3}(?:-[a-zA-Z]{2,8})?$/).default('en'),
    question: z.string().trim().max(QUESTION_LIMIT).optional(),
    webSearch: z.boolean().default(false),
    problem: z.enum(GUIDE_PROBLEMS).optional(),
};
const OrgGuideBody = z.object({
    ...Help, topic: z.enum(GUIDE_TOPICS), catalogId: CATALOG_ID.optional(),
    counts: z.object({ read: Count, other: Count, selected: Count, apps: Count }).strict().optional(),
}).strict();
const MemberGuideBody = z.object({
    ...Help, topic: z.enum(['connect', 'key', 'problem', 'use', 'apps']),
}).strict();
const StartBody = z.object({ locale: Help.locale }).strict();

const ServerWideBody = z.object({
    access: z.object({
        mode: z.enum(['everyone', 'groups', 'nobody'], { error: () => "access.mode is 'everyone', 'groups' or 'nobody'." }),
        groupIds: z.array(worded('A group id must be text.').min(1).max(200)).max(200).optional(),
    }).strict(),
}).strict();

const PolicyBody = z.object({
    remote: z.enum(policyModule.REMOTE_MODES, { error: () => `remote is one of ${policyModule.REMOTE_MODES.join(', ')}.` }),
    allowedHosts: z.array(worded('A host must be text.').max(253), { error: typeError({ invalid: 'allowedHosts is a list of host names.' }) })
        .max(policyModule.MAX_ALLOWED_HOSTS, `At most ${policyModule.MAX_ALLOWED_HOSTS} hosts.`)
        .default([]),
}).strict();

const NoBody = bodyOf({});

// ── Server administrator: the policy ────────────────────────────────

router.get('/policy', requireAuth, requireSuperAdmin, async (req, res) => {
    const { publicCatalog } = require('../core/customIntegrations/mcpLibrary/catalog');
    res.json({
        policy: await policyModule.getPolicy(),
        modes: policyModule.REMOTE_MODES,
        officialHosts: [...new Set(publicCatalog().filter(e => !e.selfHosted).map(e => e.host).filter(Boolean))],
    });
});

router.put('/policy', requireAuth, requireSuperAdmin, validate({ body: PolicyBody }), async (req, res) => {
    const bad = req.body.allowedHosts.filter(/** @param {string} h */ h => !policyModule.normalizeHostPattern(h));
    if (bad.length) {
        throw new HttpError(400, 'invalid_host', `Not a host name: ${bad.slice(0, 3).join(', ')}. Use names like mcp.example.com or *.example.com, without https:// or a path.`);
    }
    const before = await policyModule.getPolicy();
    const policy = await policyModule.setPolicy(req.body);
    try {
        await require('../stores/userStore').logAccessAudit('mcp_library.policy_update', 'platform', policyModule.POLICY_KEY, sessionUser(req).id, before, policy, null);
    } catch (err) { bestEffort('routes/mcpLibrary:anon', err); /* best effort */ }
    // Every org's tool list and capability set depends on it.
    try {
        const ent = require('../core/entitlements/entitlements');
        ent.registry.invalidateCustomIntegrationCache();
    } catch (err) { bestEffort('routes/mcpLibrary:anon#2', err); /* best effort */ }
    res.json({ policy });
});

// Public client identifiers are also the URL of the metadata document.
router.get('/oauth/:catalogId/client.json', (req, res) => {
    const metadata = oauth.metadataDocument(req.params.catalogId);
    if (!metadata) throw new HttpError(404, 'not_found', 'Not found');
    res.set('Cache-Control', 'public, max-age=300').json(metadata);
});

router.get('/oauth/status', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store').json(oauth.status(req.session.mcpSignIn, sessionUser(req).id));
});

router.post('/oauth/cancel', requireAuth, validate({ body: FlowBody }), async (req, res) => {
    await signIn.clear(req, req.body.flowId);
    res.status(204).end();
});

// ── Members: their own connections ──────────────────────────────────

router.get('/me', requireAuth, async (req, res) => {
    res.json(await members.listForMember(req));
});

router.post('/me/:id/guide', requireAuth, guideLimit, validate({ body: MemberGuideBody }), /** @param {import('express').Request<{ id: string }>} req */ async (req, res) => {
    const caller = await members.memberGuideContext(req, req.params.id);
    res.set('Cache-Control', 'no-store').json(await setup.guide({ ...caller, session: req.session }, req.body));
});

router.post('/me/:id/oauth/start', requireAuth, connectLimit, validate({ body: StartBody }), async (req, res) => {
    await signIn.start(req, res, await signIn.member(req, String(req.params.id)));
});

router.get('/me/oauth/:catalogId/callback', requireAuth, async (req, res) => {
    await signIn.callback(req, res, true);
});

router.put('/me/:id/credential', requireAuth, connectLimit, validate({ body: MemberCredentialBody }), /** @param {import('express').Request<{ id: string }>} req */ async (req, res) => {
    const { flowId, value } = req.body;
    const login = flowId ? oauth.approved(req.session.mcpSignIn, await signIn.member(req, req.params.id), flowId) : undefined;
    const result = await members.saveOwnCredential(req, req.params.id, value, login);
    if (login) await signIn.clear(req, flowId);
    res.json(result);
});

router.delete('/me/:id/credential', requireAuth, /** @param {import('express').Request<{ id: string }>} req */ async (req, res) => {
    res.json(await members.deleteOwnCredential(req, req.params.id));
});

// ── Organisation admins: the library ────────────────────────────────

/**
 * Request after the `id` param loader stashes the library row on it.
 * @typedef {import('express').Request & { libraryRow?: Awaited<ReturnType<typeof service.loadOrgRow>> }} LibraryReq
 */
const org = express.Router();
org.get('/oauth/:catalogId/callback', requirePrimaryOrgAdmin({ sessionOrgId: signIn.callbackOrgId }),
    requireFeature('mcp_marketplace'), async (req, res) => {
        await signIn.callback(req, res, false);
    });
org.use(requirePrimaryOrgAdmin(), requireFeature('mcp_marketplace'));
/** The organisation requirePrimaryOrgAdmin set. @param {{ primaryOrgId?: string }} req */
const orgIdOf = (req) => /** @type {string} */ (req.primaryOrgId);
/** The row the :id loader below set. @param {unknown} req */
const rowOf = (req) => /** @type {NonNullable<LibraryReq['libraryRow']>} */ (/** @type {LibraryReq} */ (req).libraryRow);

// Library row loader: another organisation's row, a builder row and a
// missing row are all the same 404, so the API is no existence oracle.
org.param('id', async (req, res, next, id) => {
    const row = await service.loadOrgRow(orgIdOf(req), id);
    if (!row) return next(new HttpError(404, 'not_found', 'Not found'));
    /** @type {LibraryReq} */ (req).libraryRow = row;
    next();
});

org.get('/', async (req, res) => {
    res.json(await service.getLibrary({ orgId: orgIdOf(req), isServerAdmin: isSuperAdmin(req) }));
});

org.post('/oauth/:catalogId/start', connectLimit, validate({ body: StartBody.extend({ url: Url.optional() }) }), async (req, res) => {
    await signIn.start(req, res, await signIn.installer(req, String(req.params.catalogId), req.body.url));
});

org.post('/guide', guideLimit, validate({ body: OrgGuideBody }), async (req, res) => {
    const { REMOTE_CATALOG } = require('../core/customIntegrations/mcpLibrary/catalog');
    const policy = await policyModule.getPolicy();
    if (policy.remote === 'off') throw new HttpError(403, 'policy_off', 'Adding services is disabled.');
    const allowed = REMOTE_CATALOG.filter(e => (!e.selfHosted || policyModule.allowsCustomUrls(policy))
        && (!e.auth.signIn || oauth.metadataDocument(e.id)));
    const entry = allowed.find(e => e.id === req.body.catalogId);
    if (req.body.catalogId && !entry) throw new HttpError(404, 'catalog_entry_not_found', 'Service unavailable.');
    const choices = req.body.topic === 'choose' ? allowed : [];
    res.set('Cache-Control', 'no-store').json(await setup.guide({
        userId: sessionUser(req).id, orgId: orgIdOf(req), session: req.session, member: false, entry, choices,
    }, req.body));
});

org.post('/probe', connectLimit, validate({ body: ProbeBody }), async (req, res) => {
    res.json(await service.probe(await signIn.installInput(req)));
});

org.post('/servers', connectLimit, validate({ body: InstallBody }), async (req, res) => {
    const input = await signIn.installInput(req);
    const server = await service.install({ orgId: orgIdOf(req), actorUserId: sessionUser(req).id, input });
    if (req.body.flowId) await signIn.clear(req, req.body.flowId);
    res.status(201).json({ server });
});

org.patch('/servers/:id', connectLimit, validate({ body: UpdateBody }), async (req, res) => {
    const server = await service.update({ orgId: orgIdOf(req), row: rowOf(req), actorUserId: sessionUser(req).id, patch: req.body });
    res.json({ server });
});

org.post('/servers/:id/refresh', connectLimit, validate({ body: NoBody }), async (req, res) => {
    res.json(await service.refresh({ orgId: orgIdOf(req), row: rowOf(req), actorUserId: sessionUser(req).id }));
});

org.put('/servers/:id/credential', connectLimit, validate({ body: CredentialBody }), async (req, res) => {
    res.json(await service.setSharedCredential({ orgId: orgIdOf(req), row: rowOf(req), actorUserId: sessionUser(req).id, value: req.body.value }));
});

org.delete('/servers/:id', async (req, res) => {
    res.json(await service.uninstall({ orgId: orgIdOf(req), row: rowOf(req), actorUserId: sessionUser(req).id }));
});

org.put('/server-wide/:serverId', validate({ body: ServerWideBody }), /** @param {import('express').Request<{ serverId: string }>} req */ async (req, res) => {
    const access = await service.setServerWideAccess({
        orgId: orgIdOf(req), serverId: req.params.serverId, actorUserId: sessionUser(req).id, access: req.body.access,
    });
    res.json({ access });
});

router.use('/org', requireAuth, org);

module.exports = router;
