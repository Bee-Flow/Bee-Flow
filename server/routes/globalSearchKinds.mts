/**
 * The kinds of the global search (GET /api/search, routes/globalSearch.mts):
 * what each one searches and the gate in front of it.
 *
 * The same rules as routes/studio/search.js, whose Studio kinds are reused
 * here as they are:
 *
 *   1. Every kind applies the gate its own list route sits behind, and a kind
 *      the caller may not see is left out (never a 403 for the whole search).
 *   2. Every kind reads the list its own list route returns, through the same
 *      store function, and filters that by name: the store already decides
 *      what this person may see. No new index, no query of its own across a
 *      table.
 *   3. A kind that throws is named in `errors` by the runner, never dropped
 *      quietly: "we could not look" is not "nothing found".
 *
 * Member kinds: chats (own agent and plain chats, content searched as the chat
 * list's own search does; plus the project chats the member can see), documents
 * (name, description and the text of the body), projects, project items, meeting
 * notes (title, notes and transcript), agents (the member's catalogue, no system
 * agents) and Cowork assignments (title and instructions).
 *
 * A kind returns EVERY match it found, ranked; the runner de-duplicates across
 * kinds, counts and only then cuts each list (routes/globalSearch.mts).
 */

import { createRequire } from 'node:module';
import type { Request } from 'express';

const nodeRequire = createRequire(import.meta.url);

/** Hits per kind. Chats get more room: they are what is searched most. */
export const MAX_PER_KIND = 8;
export const MAX_CHATS = 20;
/** Projects whose content (items, team chats) one search reads; the most recent first. */
export const MAX_PROJECTS = 50;
/** Hits per kind on the result page (`?limit=`), the most it may ask. */
export const MAX_PAGE_LIMIT = 50;

/** One result row. Every kind gives `id` and `name`; the rest says where it opens. */
export interface SearchHit {
    id: string;
    name: string;
    snippet?: string | null;
    [key: string]: unknown;
}

type Row = Record<string, unknown>;

export interface ChatScope {
    encrypted: boolean;
    scanned: number;
    truncated: boolean;
    nextOffset: number;
}

/** What a search reads besides the query, collected once per request. */
export interface SearchContext {
    q: string;
    /** Where the encrypted chat window starts ("Search older"). */
    older: number;
    chatScope: ChatScope | null;
    projectScope: { scanned: number; total: number } | null;
    /** The caller's projects with their content, read once for chats and project items. */
    projectContent?: Promise<ProjectContent[]>;
    /** Search within this one project only (`?project=`); the route has checked the caller's role. */
    projectId?: string | null;
}

interface CatalogueItem { type: string; id: string; title: string; description?: string; threadType?: string; agentId?: string | null; archived?: boolean }
interface ProjectContent { id: string; name: string; items: CatalogueItem[] }

export interface GlobalSearchDeps {
    agentStore: {
        searchConversations: (userId: string, q: string, filters: Row, key: unknown) => Promise<Row[]>;
        searchDirectConversations: (userId: string, q: string, filters: Row, key: unknown) => Promise<Row[]>;
        getAgents: (userId: string) => Promise<Row[]>;
        getPublishedAgents: () => Promise<Row[]>;
        getPublishedAgentsForUser: (groups: string[], orgId: string | null, orgIds: Set<string> | null) => Promise<Row[]>;
    };
    userStore: { getUser: (id: string) => Promise<Row | null>; getAllGroups: () => Promise<Row[]> };
    auth: { resolveUserGroups: (userId: string) => Promise<string[]>; resolveUserOrgIds: (req: Request) => Promise<Set<string> | null> };
    documentStore: { listDocumentsPage: (userId: string, options: Row) => Promise<{ documents: Row[] }> };
    notebooksVisible: (req: Request) => Promise<boolean>;
    projectStore: {
        listUserProjects: (userId: string, groups: string[], options: Row) => Promise<Row[]>;
        getProjectRole: (userId: string, projectId: string, groups: string[]) => Promise<string | null>;
    };
    catalogue: (project: Row, userId: string) => Promise<CatalogueItem[]>;
    coworkStore: { getSchedules: (userId: string) => Promise<Row[]> };
    /** The text of the documents the member may open (documentStore.searchDocumentBodies, in the request's encryption session). */
    documentBodies: (req: Request, q: string) => Promise<{ hits: Row[] }>;
    /** The meeting notes the member may open, title, notes and transcript (transcriptionStore.searchTranscriptions). */
    meetingStore: { searchTranscriptions: (userId: string, q: string, scope: Row) => Promise<{ hits: Row[]; truncated?: boolean }> };
    /** routes/transcriptions/shared.js resolveAccessContext: who the meeting list is read for. */
    meetingAccess: (req: Request) => Promise<Row>;
    /** The /api/transcriptions mount gate: the meetings module and the meeting_notes capability. */
    meetingsGate: (req: Request) => Promise<boolean>;
    /** routes/studio/shared.js solutionsGate: the /api/projects mount gate. */
    projectsGate: (req: Request) => Promise<boolean>;
}

export interface GlobalKind {
    key: string;
    gate: (req: Request, d: GlobalSearchDeps) => Promise<boolean>;
    search: (req: Request, d: GlobalSearchDeps, ctx: SearchContext) => Promise<SearchHit[]>;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const userIdOf = (req: Request): string => String(req.session?.user?.id || '');
const contains = (value: unknown, needle: string): boolean => text(value).toLowerCase().includes(needle);
const { snippetAround } = nodeRequire('../utils/searchSnippet.mts') as typeof import('../utils/searchSnippet.mts');

/** A name that starts with the term first, then the store's own order (most recent first). */
export function rankByName<T extends { name: string }>(hits: T[], needle: string, max = Number.POSITIVE_INFINITY): T[] {
    return hits
        .map((hit, i) => ({ hit, i, starts: hit.name.toLowerCase().startsWith(needle) ? 0 : 1 }))
        .sort((a, b) => (a.starts - b.starts) || (a.i - b.i))
        .slice(0, max)
        .map(({ hit }) => hit);
}

/** Rows whose name, or else description, holds the term; the description gives the excerpt. */
function byNameOrDescription(rows: Row[], needle: string, nameKey = 'name', descKey = 'description'): SearchHit[] {
    const hits: SearchHit[] = [];
    for (const row of rows) {
        const name = text(row[nameKey]);
        const inName = name.toLowerCase().includes(needle);
        const snippet = inName ? null : snippetAround(row[descKey], needle);
        if (inName || snippet) hits.push({ id: String(row.id), name, snippet });
    }
    return rankByName(hits, needle);
}

// ── Projects and what is in them ─────────────────────────────────────────

/**
 * The caller's collaborative projects with their catalogue, each read under
 * the same role check as GET /api/projects/:id/search (viewer or more), the
 * most recent MAX_PROJECTS of them. Read once per request.
 */
function projectContentOf(req: Request, d: GlobalSearchDeps, ctx: SearchContext): Promise<ProjectContent[]> {
    if (!ctx.projectContent) {
        ctx.projectContent = (async () => {
            const userId = userIdOf(req);
            const groups = await d.auth.resolveUserGroups(userId);
            const all = await d.projectStore.listUserProjects(userId, groups, { kind: 'workspace' });
            const projects = ctx.projectId ? all.filter((p) => String(p.id) === ctx.projectId) : all;
            const readable = projects.slice(0, MAX_PROJECTS);
            ctx.projectScope = { scanned: readable.length, total: projects.length };
            const out: ProjectContent[] = [];
            for (const project of readable) {
                const id = String(project.id);
                if (!(await d.projectStore.getProjectRole(userId, id, groups))) continue;
                out.push({ id, name: text(project.name), items: await d.catalogue(project, userId) });
            }
            return out;
        })();
    }
    return ctx.projectContent;
}

const ITEM_TYPES = new Set(['task', 'document', 'notebook', 'meeting', 'file']);

// ── Chats ────────────────────────────────────────────────────────────────

function mergeScope(a: Row, b: Row): ChatScope {
    return {
        encrypted: !!(a.encrypted || b.encrypted),
        scanned: Math.max(Number(a.scanned) || 0, Number(b.scanned) || 0),
        truncated: !!(a.truncated || b.truncated),
        nextOffset: Math.max(Number(a.nextOffset) || 0, Number(b.nextOffset) || 0),
    };
}

/** The member's own agent and plain chats: the chat list's own search (title and content). */
async function ownChats(req: Request, d: GlobalSearchDeps, ctx: SearchContext): Promise<SearchHit[]> {
    const userId = userIdOf(req);
    const key = req.session?.encryptionKey;
    const agentScope: Row = {};
    const directScope: Row = {};
    const [agentRows, directRows] = await Promise.all([
        d.agentStore.searchConversations(userId, ctx.q, { scope: agentScope, scanOffset: ctx.older }, key),
        d.agentStore.searchDirectConversations(userId, ctx.q, { scope: directScope, scanOffset: ctx.older }, key),
    ]);
    ctx.chatScope = mergeScope(agentScope, directScope);
    const hit = (r: Row, chatKind: 'agent' | 'direct'): SearchHit => ({
        id: String(r.id),
        name: text(r.title),
        snippet: (r.snippet as string | null | undefined) ?? null,
        matchRole: text(r.match_role) || 'title',
        chatKind,
        agentId: chatKind === 'agent' ? (r.agent_id ?? null) : null,
        agentName: chatKind === 'agent' ? (r.agent_name ?? null) : null,
        agentAvatar: chatKind === 'agent' ? (r.agent_avatar ?? null) : null,
        modelTier: r.model_tier ?? null,
        updatedAt: r.updated_at ?? null,
    });
    return [...agentRows.map((r) => hit(r, 'agent')), ...directRows.map((r) => hit(r, 'direct'))]
        .sort((a, b) => new Date(String(b.updatedAt)).getTime() - new Date(String(a.updatedAt)).getTime());
}

/**
 * The chats of the member's projects (team chats, and chats shared into the
 * project), by title. A chat of the member's own that is shared into a project
 * is in `chats` too; the overlay lists it once.
 */
async function projectChats(req: Request, d: GlobalSearchDeps, ctx: SearchContext): Promise<SearchHit[]> {
    const hits: SearchHit[] = [];
    const seen = new Set<string>();
    for (const project of await projectContentOf(req, d, ctx)) {
        for (const item of project.items) {
            if (item.type !== 'chat' || seen.has(item.id) || !contains(item.title, ctx.q)) continue;
            seen.add(item.id);
            hits.push({
                id: item.id, name: item.title, snippet: null, matchRole: 'title',
                chatKind: item.threadType ? 'shared' : 'project',
                threadType: item.threadType ?? null, agentId: item.agentId ?? null,
                projectId: project.id, projectName: project.name,
            });
        }
    }
    return rankByName(hits, ctx.q);
}

// ── Agents ───────────────────────────────────────────────────────────────

const isNormalAgent = (a: Row): boolean => a.owner_id !== 'system' && a.owner_id !== 'swarm' && a._type !== 'research';

/**
 * The published agents this member may chat with: the list GET /agents/published
 * returns (routes/agents/published.js), through the same store functions and
 * the same group and organisation narrowing.
 */
async function publishedAgentsFor(req: Request, d: GlobalSearchDeps): Promise<Row[]> {
    if (req.session?.isAdmin || req.session?.user?.role === 'admin') return d.agentStore.getPublishedAgents();
    const user = await d.userStore.getUser(userIdOf(req));
    const groups = groupsOf(user?.groups);
    if (!(await mayChatWithPublished(d, groups))) return [];
    const orgIds = await d.auth.resolveUserOrgIds(req);
    return d.agentStore.getPublishedAgentsForUser(groups, text(user?.organizationId) || null, orgIds);
}

/** A user's group ids, stored as a list or as JSON text. */
function groupsOf(raw: unknown): string[] {
    if (Array.isArray(raw)) return raw.map(String);
    if (typeof raw !== 'string') return [];
    try {
        const parsed: unknown = JSON.parse(raw || '[]');
        return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
        return [];
    }
}

/** False when the member's groups limit the agent types and chat agents are not among them. */
async function mayChatWithPublished(d: GlobalSearchDeps, groups: string[]): Promise<boolean> {
    const all = await d.userStore.getAllGroups();
    const allowed = new Set<string>();
    for (const gid of groups) {
        const types = all.find((g) => g.id === gid)?.allowedAgentTypes;
        if (Array.isArray(types)) for (const t of types) allowed.add(String(t));
    }
    return allowed.size === 0 || allowed.has('chat');
}

// ── The kinds ────────────────────────────────────────────────────────────

const always = async (): Promise<boolean> => true;

export const MEMBER_KINDS: readonly GlobalKind[] = [
    {
        // GET /agents/conversations/search: the member's own chats, title and content.
        key: 'chats',
        gate: always,
        search: (req, d, ctx) => ownChats(req, d, ctx),
    },
    {
        // The chat items of GET /api/projects/:id/search, behind the /api/projects mount gate.
        key: 'projectChats',
        gate: (req, d) => d.projectsGate(req),
        search: (req, d, ctx) => projectChats(req, d, ctx),
    },
    {
        // GET /api/studio-documents: the library list, filtered by its own query,
        // then the text of the bodies under the same read rule.
        key: 'documents',
        gate: always,
        search: (req, d, ctx) => searchDocuments(req, d, ctx),
    },
    {
        // GET /api/projects?kind=workspace, behind the /api/projects mount gate.
        key: 'projects',
        gate: (req, d) => d.projectsGate(req),
        search: async (req, d, ctx) => {
            const userId = userIdOf(req);
            const projects = await d.projectStore.listUserProjects(userId, await d.auth.resolveUserGroups(userId), { kind: 'workspace' });
            const updated = new Map(projects.map((p) => [String(p.id), p.updatedAt ?? p.updated_at ?? null]));
            return byNameOrDescription(projects, ctx.q).map((h) => ({ ...h, updatedAt: updated.get(h.id) ?? null }));
        },
    },
    {
        // GET /api/projects/:id/search per project: tasks, documents, notebooks, meetings and files.
        key: 'projectItems',
        gate: (req, d) => d.projectsGate(req),
        search: async (req, d, ctx) => {
            const hits: SearchHit[] = [];
            for (const project of await projectContentOf(req, d, ctx)) {
                for (const item of project.items) {
                    if (!ITEM_TYPES.has(item.type)) continue;
                    const inTitle = contains(item.title, ctx.q);
                    const snippet = inTitle ? null : snippetAround(item.description, ctx.q);
                    if (inTitle || snippet) hits.push({ id: item.id, name: item.title, snippet, itemType: item.type, projectId: project.id, projectName: project.name });
                }
            }
            return rankByName(hits, ctx.q);
        },
    },
    {
        // GET /agents (own) and GET /agents/published (shared with the member), without system agents.
        key: 'agents',
        gate: always,
        search: async (req, d, ctx) => {
            const [own, published] = await Promise.all([d.agentStore.getAgents(userIdOf(req)), publishedAgentsFor(req, d)]);
            const seen = new Set<string>();
            const rows = [...own, ...published].filter((a) => {
                const id = String(a.id);
                if (!isNormalAgent(a) || seen.has(id)) return false;
                seen.add(id);
                return true;
            });
            const avatarOf = new Map(rows.map((a) => [String(a.id), a.avatar ?? null]));
            return byNameOrDescription(rows, ctx.q).map((h) => ({ ...h, avatar: avatarOf.get(h.id) ?? null }));
        },
    },
    {
        // GET /api/cowork: the member's own assignments, by title and instructions.
        key: 'coworkTasks',
        gate: always,
        search: async (req, d, ctx) => byNameOrDescription(await d.coworkStore.getSchedules(userIdOf(req)), ctx.q, 'title', 'prompt'),
    },
    {
        // GET /api/transcriptions: the meeting list's read rule, behind its mount gate.
        key: 'meetingNotes',
        gate: (req, d) => d.meetingsGate(req),
        search: async (req, d, ctx) => {
            const { hits } = await d.meetingStore.searchTranscriptions(userIdOf(req), ctx.q, await d.meetingAccess(req));
            return rankByName(hits.map((m): SearchHit => ({
                id: String(m.id), name: text(m.title), snippet: (m.snippet as string | null | undefined) ?? null,
                matchIn: text(m.matchIn) || 'title', projectId: m.projectId ? String(m.projectId) : null,
                updatedAt: m.createdAt ?? null,
            })), ctx.q);
        },
    },
];

/** The kinds that answer within one project (`?project=`); the rest are not about a project. */
export const PROJECT_KINDS: ReadonlySet<string> = new Set(['projectChats', 'projectItems', 'documents', 'meetingNotes']);

// ── Documents ────────────────────────────────────────────────────────────

/** The library by name and description, then the body text; each document once. */
async function searchDocuments(req: Request, d: GlobalSearchDeps, ctx: SearchContext): Promise<SearchHit[]> {
    const includeNotebooks = await d.notebooksVisible(req);
    const [{ documents }, bodies] = await Promise.all([
        d.documentStore.listDocumentsPage(userIdOf(req), { query: ctx.q, limit: 200, includeNotebooks }),
        d.documentBodies(req, ctx.q),
    ]);
    const info = new Map(documents.map((doc) => [String(doc.id), doc]));
    const named = byNameOrDescription(documents, ctx.q).map((h): SearchHit => {
        const doc = info.get(h.id) || {};
        return { ...h, docType: text(doc.docType) || null, projectId: (doc.projectId as string | null | undefined) ?? null, updatedAt: doc.updatedAt ?? null };
    });
    const seen = new Set(named.map((h) => h.id));
    const inText: SearchHit[] = [];
    for (const b of bodies.hits) {
        const id = String(b.id);
        if (seen.has(id)) continue;
        seen.add(id);
        inText.push({ id, name: text(b.name), snippet: text(b.snippet) || null, docType: text(b.docType) || null,
            projectId: b.projectId ? String(b.projectId) : null, updatedAt: b.updatedAt ?? null });
    }
    return [...named, ...inText];
}
