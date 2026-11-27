/**
 * GET /api/search?q= — the one search behind Ctrl+K, in the hub, a project
 * and Studio alike.
 *
 *   → { query, tooShort, results: { <kind>: [{ id, name, snippet?, … }] },
 *       errors: [<kind>], searched: [<kind>],
 *       scope: { chats: { encrypted, scanned, truncated, nextOffset } | null,
 *                projects: { scanned, total } | null } }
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
const { MEMBER_KINDS, rankByName } = nodeRequire('./globalSearchKinds.mts') as typeof import('./globalSearchKinds.mts');

/** Below this, no store is touched at all. Mirrors routes/studio/search.js. */
export const MIN_QUERY_LENGTH = 2;
/** What we accept; a longer q is cut, not refused (the overlay has no maxLength). */
export const MAX_QUERY_LENGTH = 200;

/** The Studio kinds this search shares with GET /api/studio/search. Agents and meeting notes are listed once. */
const STUDIO_SHARED = ['meetingNotes', 'automations', 'datatables', 'apps', 'webpages', 'skills', 'knowledge', 'solutions'];

const Q_TEXT = 'q is the text to search for, sent once.';
const OLDER_TEXT = 'older is where the next window of older chats starts, a whole number.';
export const GlobalSearchQuery = z.object({
    q: z.string({ error: typeError({ invalid: Q_TEXT }) }).optional(),
    older: z.coerce.number({ error: typeError({ invalid: OLDER_TEXT }) }).int(OLDER_TEXT).min(0, OLDER_TEXT).max(1_000_000, OLDER_TEXT).optional(),
}, {
    error: (iss: { code?: string; keys?: string[] }) => (iss.code === 'unrecognized_keys'
        ? `The search takes q, the text to look for, and older (got ${(iss.keys || []).map((k) => `"${k}"`).join(', ')}).`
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
        projectsGate: (req) => studioShared().solutionsGate(req, {
            get modules() { return gateDeps.modules(); },
            get entitlements() { return gateDeps.entitlements(); },
            get configStore() { return gateDeps.configStore(); },
        }),
    };
}

function defaultStudio(): NonNullable<GlobalSearchRouterDeps['studio']> {
    const studio = nodeRequire('./studio/search') as StudioSearchModule;
    return { kinds: studio.KINDS, deps: studio.makeDefaultDeps(), rankAndCap: studio.rankAndCap };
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
    const allKinds = (): RunnableKind[] => {
        if (!kinds) kinds = runnableKinds(deps.member || defaultMemberDeps(), deps.studio || defaultStudio());
        return kinds;
    };
    // Named require…: the route-surface sweep (auth/accessRegistry.sweep.test.js) reads the gate off this chain.
    const requireSignedInUser: RequestHandler = requireSignedIn || (nodeRequire('../auth') as { requireAuth: RequestHandler }).requireAuth;

    router.get('/', requireSignedInUser, validate({ query: GlobalSearchQuery }), async (req: Request, res: Response) => {
        res.set('Cache-Control', 'private, no-store');
        const q = String(req.query.q ?? '').trim().slice(0, MAX_QUERY_LENGTH);
        const older = Number(req.query.older ?? 0) || 0;
        if (q.length < MIN_QUERY_LENGTH) {
            res.json({ query: q, tooShort: true, results: {}, errors: [], searched: [], scope: { chats: null, projects: null } });
            return;
        }
        const ctx: SearchContext = { q: q.toLowerCase(), older, chatScope: null, projectScope: null };
        // "Search older" reads the next window of chats and nothing else.
        const run = older > 0 ? allKinds().filter((k) => k.key === 'chats') : allKinds();
        const { results, errors, searched } = await runGlobalSearch(req, run, ctx);
        res.json({ query: q, tooShort: false, results, errors, searched, scope: { chats: ctx.chatScope, projects: ctx.projectScope } });
    });
    return router;
}

export const globalSearchRouter: Router = makeGlobalSearchRouter();
