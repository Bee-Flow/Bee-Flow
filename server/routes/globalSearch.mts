/**
 * GET /api/search?q= — the one search behind Ctrl+K, in the hub, a project
 * and Studio alike.
 *
 *   → { query, tooShort, results: { <kind>: [{ id, name, snippet?, … }] },
 *       counts: { <kind>: n }, scopes: { all, chats, meetings, documents, projects, tasks },
 *       errors: [<kind>], searched: [<kind>],
 *       scope: { chats: { encrypted, scanned, truncated, nextOffset } | null,
 *                projects: { scanned, total } | null, project: { id, name } | null } }
 *
 * `?project=<id>` searches within one project the caller holds a role in (a
 * 404 otherwise): its chats, items, documents and meetings. `?limit=` is how
 * many hits per kind the result page wants (default 8, chats 20).
 * Each item is listed once and counted per scope (usecases/globalSearchMerge.mts).
 *
 * The contract of routes/studio/search.js, widened to what a member looks for:
 *
 *   - Each kind goes through the store function and the gate of its own list
 *     route (routes/globalSearchKinds.mts, and the Studio kinds of
 *     routes/studio/search.js as they are). A kind the caller may not see is
 *     left out; a kind that threw is named in `errors`; a kind searched with
 *     no match is an empty list. `searched` names the kinds that answered, so
 *     the overlay can say what it looked through.
 *   - Not cached (`Cache-Control: private, no-store`).
 *   - A query under MIN_QUERY_LENGTH touches no store (`tooShort`).
 *
 * Under encryption, chat content can only be searched by decrypting in the
 * process, so that part reads a window of the most recent conversations.
 * `scope.chats` says how many and whether older ones exist; `?older=<n>`
 * (scope.chats.nextOffset) searches the next window, chats only.
 *
 * Mounted at /api/search beside the search service's own routes
 * (routes/search.js); this router answers GET / only and carries its own
 * sign-in gate, so it never stands in front of the service's API-key routes.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { GlobalKind, GlobalSearchDeps, SearchContext, SearchHit } from './globalSearchKinds.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { z, typeError } = nodeRequire('../utils/zod') as { z: typeof import('zod').z; typeError: (texts: { invalid: string }) => (iss: unknown) => string | undefined };
const log = nodeRequire('../telemetry/log') as { warn: (...args: unknown[]) => void };
const { MEMBER_KINDS, PROJECT_KINDS, MAX_PER_KIND, MAX_CHATS, MAX_PAGE_LIMIT, rankByName } = nodeRequire('./globalSearchKinds.mts') as typeof import('./globalSearchKinds.mts');
const { countAndCap, dedupe, withinProject, zeroScopes } = nodeRequire('../usecases/globalSearchMerge.mts') as typeof import('../usecases/globalSearchMerge.mts');
const { HttpError } = nodeRequire('../core/http/errors') as { HttpError: new (status: number, code: string, message: string) => Error };

/** Below this, no store is touched at all. Mirrors routes/studio/search.js. */
export const MIN_QUERY_LENGTH = 2;
/** What we accept; a longer q is cut, not refused (the overlay has no maxLength). */
export const MAX_QUERY_LENGTH = 200;

/** The Studio kinds this search shares with GET /api/studio/search. Agents and meeting notes are member kinds here. */
const STUDIO_SHARED = ['automations', 'datatables', 'apps', 'webpages', 'skills', 'knowledge', 'solutions'];

const Q_TEXT = 'q is the text to search for, sent once.';
const OLDER_TEXT = 'older is where the next window of older chats starts, a whole number.';
const PROJECT_TEXT = 'project is the id of one project to search within.';
const LIMIT_TEXT = `limit is how many hits per kind, a whole number from 1 to ${MAX_PAGE_LIMIT}.`;
export const GlobalSearchQuery = z.object({
    q: z.string({ error: typeError({ invalid: Q_TEXT }) }).optional(),
    older: z.coerce.number({ error: typeError({ invalid: OLDER_TEXT }) }).int(OLDER_TEXT).min(0, OLDER_TEXT).max(1_000_000, OLDER_TEXT).optional(),
    project: z.string({ error: typeError({ invalid: PROJECT_TEXT }) }).min(1, PROJECT_TEXT).max(200, PROJECT_TEXT).optional(),
    limit: z.coerce.number({ error: typeError({ invalid: LIMIT_TEXT }) }).int(LIMIT_TEXT).min(1, LIMIT_TEXT).max(MAX_PAGE_LIMIT, LIMIT_TEXT).optional(),
}, {
    error: (iss: { code?: string; keys?: string[] }) => (iss.code === 'unrecognized_keys'
        ? `The search takes q, the text to look for, older, project and limit (got ${(iss.keys || []).map((k) => `"${k}"`).join(', ')}).`
        : undefined),
}).strict();

interface StudioKind {
    key: string;
    gate: (req: Request, d: unknown) => Promise<boolean>;
    search: (req: Request, d: unknown, q: string) => Promise<Array<Record<string, unknown>>>;
}
interface StudioSearchModule {
    KINDS: StudioKind[];
    rankAndCap: (rows: Array<Record<string, unknown>>, needle: string) => Array<{ id: string; name: string }>;
    makeDefaultDeps: () => unknown;
}

/** A kind of either half, run the same way. */
interface RunnableKind {
    key: string;
    gate: (req: Request) => Promise<boolean>;
    search: (req: Request, ctx: SearchContext) => Promise<SearchHit[]>;
}

export interface GlobalSearchRouterDeps {
    member?: GlobalSearchDeps;
    /** The Studio half: routes/studio/search.js's kinds over its own dependencies. */
    studio?: { kinds: StudioKind[]; deps: unknown; rankAndCap: StudioSearchModule['rankAndCap'] };
}

function defaultMemberDeps(): GlobalSearchDeps {
    const lazy = <T,>(path: string) => () => nodeRequire(path) as T;
    const agentStore = lazy<GlobalSearchDeps['agentStore']>('../stores/agentStore');
    const userStore = lazy<GlobalSearchDeps['userStore']>('../stores/userStore');
    const auth = lazy<GlobalSearchDeps['auth']>('../auth');
    const projectStore = lazy<GlobalSearchDeps['projectStore']>('../stores/projectStore');
    const studioShared = lazy<{ solutionsGate: (req: Request, d: unknown) => Promise<boolean> }>('./studio/shared');
    const gateDeps = { modules: () => nodeRequire('../modules'), entitlements: () => nodeRequire('../core/entitlements/entitlements'), configStore: () => nodeRequire('../stores/configStore') };
    return {
        agentStore: {
            searchConversations: (...a) => agentStore().searchConversations(...a),
            searchDirectConversations: (...a) => agentStore().searchDirectConversations(...a),
            getAgents: (id) => agentStore().getAgents(id),
            getPublishedAgents: () => agentStore().getPublishedAgents(),
            getPublishedAgentsForUser: (...a) => agentStore().getPublishedAgentsForUser(...a),
        },
        userStore: { getUser: (id) => userStore().getUser(id), getAllGroups: () => userStore().getAllGroups() },
        auth: { resolveUserGroups: (id) => auth().resolveUserGroups(id), resolveUserOrgIds: (req) => auth().resolveUserOrgIds(req) },
        documentStore: { listDocumentsPage: (id, o) => (nodeRequire('../stores/documentStore') as GlobalSearchDeps['documentStore']).listDocumentsPage(id, o) },
        notebooksVisible: (req) => (nodeRequire('./studioDocuments/notebooks') as { notebooksVisible: GlobalSearchDeps['notebooksVisible'] }).notebooksVisible(req),
        projectStore: {
            listUserProjects: (...a) => projectStore().listUserProjects(...a),
            getProjectRole: (...a) => projectStore().getProjectRole(...a),
        },
        catalogue: (project, userId) => (nodeRequire('../projects/catalogue') as { catalogue: GlobalSearchDeps['catalogue'] }).catalogue(project, userId),
        coworkStore: { getSchedules: (id) => (nodeRequire('../stores/coworkStore') as GlobalSearchDeps['coworkStore']).getSchedules(id) },
        // The library's encryption session (routes/studioDocuments.js), so a sealed body opens as it does there.
        documentBodies: (req, q) => {
            const { sessions } = nodeRequire('../stores/lib/documentCrypto') as { sessions: { run: <T>(store: Request, fn: () => T) => T } };
            const store = nodeRequire('../stores/documentStore') as { searchDocumentBodies: (userId: string, q: string) => Promise<{ hits: Array<Record<string, unknown>> }> };
            return sessions.run(req, () => store.searchDocumentBodies(String(req.session?.user?.id || ''), q));
        },
        meetingStore: { searchTranscriptions: (...a) => (nodeRequire('../stores/transcriptionStore') as GlobalSearchDeps['meetingStore']).searchTranscriptions(...a) },
        // The meeting list's readers, without the platform-wide bypass: search reads what a member could open.
        meetingAccess: async (req) => {
            const { orgIds, userGroupIds } = await (nodeRequire('./transcriptions/shared') as { resolveAccessContext: (r: Request) => Promise<{ orgIds: string[] | null; userGroupIds: string[] }> }).resolveAccessContext(req);
            return { orgIds: orgIds || [], userGroupIds, isSuperAdmin: false };
        },
        meetingsGate: (req) => {
            const studio = studioSearch();
            const kind = studio.KINDS.find((k) => k.key === 'meetingNotes');
            return kind ? kind.gate(req, studioSearchDeps()) : Promise.resolve(false);
        },
        projectsGate: (req) => studioShared().solutionsGate(req, {
            get modules() { return gateDeps.modules(); },
            get entitlements() { return gateDeps.entitlements(); },
            get configStore() { return gateDeps.configStore(); },
        }),
    };
}

const studioSearch = () => nodeRequire('./studio/search') as StudioSearchModule;
let studioDepsOnce: unknown = null;
/** Studio's own dependencies, made once and shared by its kinds and the meetings gate. */
function studioSearchDeps(): unknown {
    if (!studioDepsOnce) studioDepsOnce = studioSearch().makeDefaultDeps();
    return studioDepsOnce;
}

function defaultStudio(): NonNullable<GlobalSearchRouterDeps['studio']> {
    const studio = studioSearch();
    return { kinds: studio.KINDS, deps: studioSearchDeps(), rankAndCap: studio.rankAndCap };
}

/** The member kinds, then the Studio kinds both searches share, in one list. */
function runnableKinds(member: GlobalSearchDeps, studio: NonNullable<GlobalSearchRouterDeps['studio']>): RunnableKind[] {
    const own = MEMBER_KINDS.map((k: GlobalKind): RunnableKind => ({
        key: k.key,
        gate: (req) => k.gate(req, member),
        search: (req, ctx) => k.search(req, member, ctx),
    }));
    const shared = studio.kinds.filter((k) => STUDIO_SHARED.includes(k.key)).map((k): RunnableKind => ({
        key: k.key,
        gate: (req) => k.gate(req, studio.deps),
        search: async (req, ctx) => rankByName(studio.rankAndCap(await k.search(req, studio.deps, ctx.q), ctx.q), ctx.q),
    }));
    return [...own, ...shared];
}

/** Every kind behind its own gate and its own try/catch; a throw is named in `errors`. */
export async function runGlobalSearch(req: Request, kinds: RunnableKind[], ctx: SearchContext) {
    const results: Record<string, SearchHit[]> = {};
    const errors: string[] = [];
    await Promise.all(kinds.map(async (kind) => {
        try {
            if (!(await kind.gate(req))) return;
        } catch (err) {
            errors.push(kind.key);
            log.warn(`[GlobalSearch] gate ${kind.key} failed:`, (err as Error)?.message || err);
            return;
        }
        try {
            const hits = await kind.search(req, ctx);
            results[kind.key] = Array.isArray(hits) ? hits : [];
        } catch (err) {
            errors.push(kind.key);
            log.warn(`[GlobalSearch] ${kind.key} failed:`, (err as Error)?.message || err);
        }
    }));
    errors.sort();
    return { results, errors, searched: Object.keys(results).sort() };
}

export function makeGlobalSearchRouter(deps: GlobalSearchRouterDeps = {}, requireSignedIn?: RequestHandler): Router {
    const router = express.Router();
    let kinds: RunnableKind[] | null = null;
    let member: GlobalSearchDeps | null = null;
    const memberDeps = (): GlobalSearchDeps => {
        if (!member) member = defaultMemberDeps();
        return member;
    };
    const allKinds = (): RunnableKind[] => {
        if (!kinds) kinds = runnableKinds(deps.member || memberDeps(), deps.studio || defaultStudio());
        return kinds;
    };
    // Named require…: the route-surface sweep (auth/accessRegistry.sweep.test.js) reads the gate off this chain.
    const requireSignedInUser: RequestHandler = requireSignedIn || (nodeRequire('../auth') as { requireAuth: RequestHandler }).requireAuth;

    router.get('/', requireSignedInUser, validate({ query: GlobalSearchQuery }), async (req: Request, res: Response) => {
        res.set('Cache-Control', 'private, no-store');
        const q = String(req.query.q ?? '').trim().slice(0, MAX_QUERY_LENGTH);
        const older = Number(req.query.older ?? 0) || 0;
        const limit = Number(req.query.limit ?? 0) || 0;
        // A project the caller may not open is "not found", as on its own page; checked before the length, so the answer never says it exists.
        const project = req.query.project ? await projectInScope(req, deps.member || memberDeps(), String(req.query.project)) : null;
        if (q.length < MIN_QUERY_LENGTH) {
            res.json({ query: q, tooShort: true, results: {}, counts: {}, scopes: zeroScopes(), errors: [], searched: [], scope: { chats: null, projects: null, project } });
            return;
        }
        const ctx: SearchContext = { q: q.toLowerCase(), older, chatScope: null, projectScope: null, projectId: project?.id ?? null };
        // "Search older" reads the next window of chats and nothing else; a project search its project's kinds.
        const run = older > 0 ? allKinds().filter((k) => k.key === 'chats')
            : project ? allKinds().filter((k) => PROJECT_KINDS.has(k.key)) : allKinds();
        const answer = await runGlobalSearch(req, run, ctx);
        const names = new Map((ctx.projectContent ? await ctx.projectContent : []).map((p) => [p.id, p.name]));
        let merged = dedupe(answer.results, names);
        if (project) merged = withinProject(merged, project.id);
        const capOf = (kind: string) => limit || (kind === 'chats' ? MAX_CHATS : MAX_PER_KIND);
        const { results, counts, scopes } = countAndCap(merged, capOf);
        res.json({
            query: q, tooShort: false, results, counts, scopes, errors: answer.errors, searched: answer.searched,
            scope: { chats: ctx.chatScope, projects: ctx.projectScope, project },
        });
    });
    return router;
}

/** The project a search is narrowed to, when the caller holds a role in it; else a 404. */
async function projectInScope(req: Request, d: GlobalSearchDeps, projectId: string): Promise<{ id: string; name: string }> {
    const notFound = () => new HttpError(404, 'project_not_found', 'Project not found.');
    if (!(await d.projectsGate(req))) throw notFound();
    const userId = String(req.session?.user?.id || '');
    const groups = await d.auth.resolveUserGroups(userId);
    if (!(await d.projectStore.getProjectRole(userId, projectId, groups))) throw notFound();
    const listed = (await d.projectStore.listUserProjects(userId, groups, { kind: 'workspace' })).find((p) => String(p.id) === projectId);
    if (!listed) throw notFound();
    return { id: projectId, name: typeof listed.name === 'string' ? listed.name : '' };
}

export const globalSearchRouter: Router = makeGlobalSearchRouter();
