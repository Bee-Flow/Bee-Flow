/**
 * What the one search (GET /api/search, routes/globalSearch.mts) does with
 * the kinds' answers before it sends them: each item once, the place it lives
 * named on it, counted per scope, and only then cut to the page size.
 *
 *   - De-duplication. A meeting filed in a project is a meeting note AND a
 *     project item; a document filed in a project the same; a chat of the
 *     member's own shared into a project is an own chat AND a project chat.
 *     Each is listed once, under its own kind, with the project's id and name
 *     on it, so the overlay can say "Kantoorverhuizing · 27 Nov".
 *   - Scopes. The overlay always shows the same six: All, Chats, Meetings,
 *     Documents, Projects, Tasks, each with its count, zeros included, so a
 *     member sees that everything was searched. Agents, Cowork assignments
 *     and the Studio kinds count under All only.
 *   - Counts are of every match a kind found, before the cut.
 *
 * Pure: the route runs it, the tests read it.
 */

/** One result row of the search (routes/globalSearchKinds.mts SearchHit): `id` and `name`, the rest per kind. */
export interface SearchHit {
    id: string;
    name: string;
    [key: string]: unknown;
}

export const SCOPES = ['all', 'chats', 'meetings', 'documents', 'projects', 'tasks'] as const;
export type Scope = typeof SCOPES[number];

const ITEM_SCOPE: Record<string, Scope> = { task: 'tasks', meeting: 'meetings', document: 'documents', notebook: 'documents', file: 'documents' };

/** The scope (besides All) one hit of a kind is counted under; null for All only. */
export function scopeOf(kind: string, hit: SearchHit): Exclude<Scope, 'all'> | null {
    if (kind === 'chats' || kind === 'projectChats') return 'chats';
    if (kind === 'meetingNotes') return 'meetings';
    if (kind === 'documents') return 'documents';
    if (kind === 'projects') return 'projects';
    if (kind === 'projectItems') {
        const s = ITEM_SCOPE[String(hit.itemType || '')];
        return s && s !== 'all' ? s : null;
    }
    return null;
}

/** Own kind ← the project kind it repeats, and which project items it repeats. */
const TWINS: ReadonlyArray<{ own: string; project: string; itemTypes?: ReadonlySet<string> }> = [
    { own: 'meetingNotes', project: 'projectItems', itemTypes: new Set(['meeting']) },
    { own: 'documents', project: 'projectItems', itemTypes: new Set(['document', 'notebook']) },
    { own: 'chats', project: 'projectChats' },
];

/**
 * Each item once. A project hit that repeats an own hit is dropped and lends
 * its project to the own one; an own hit filed in a project gets the
 * project's name from `projectNames`.
 */
export function dedupe(results: Record<string, SearchHit[]>, projectNames: ReadonlyMap<string, string>): Record<string, SearchHit[]> {
    const out: Record<string, SearchHit[]> = { ...results };
    for (const { own, project, itemTypes } of TWINS) {
        const mine = out[own];
        const theirs = out[project];
        if (!mine || !theirs) continue;
        const twinOf = new Map<string, SearchHit>();
        for (const hit of theirs) if (!itemTypes || itemTypes.has(String(hit.itemType || ''))) twinOf.set(hit.id, hit);
        const repeated = new Set<string>();
        out[own] = mine.map((hit) => {
            const twin = twinOf.get(hit.id);
            if (!twin) return hit;
            repeated.add(hit.id);
            return { ...hit, projectId: hit.projectId ?? twin.projectId ?? null, projectName: hit.projectName ?? twin.projectName ?? null };
        });
        out[project] = theirs.filter((hit) => !(repeated.has(hit.id) && (!itemTypes || itemTypes.has(String(hit.itemType || '')))));
    }
    for (const kind of ['meetingNotes', 'documents', 'chats']) {
        const hits = out[kind];
        if (!hits) continue;
        out[kind] = hits.map((hit) => {
            const id = typeof hit.projectId === 'string' ? hit.projectId : null;
            return id && !hit.projectName && projectNames.has(id) ? { ...hit, projectName: projectNames.get(id) } : hit;
        });
    }
    return out;
}

/** Hits of a kind that belong to one project (`?project=`); a kind without a project field keeps none. */
export function withinProject(results: Record<string, SearchHit[]>, projectId: string): Record<string, SearchHit[]> {
    const out: Record<string, SearchHit[]> = {};
    for (const [kind, hits] of Object.entries(results)) out[kind] = hits.filter((hit) => hit.projectId === projectId);
    return out;
}

export type ScopeCounts = Record<Scope, number>;

export const zeroScopes = (): ScopeCounts => ({ all: 0, chats: 0, meetings: 0, documents: 0, projects: 0, tasks: 0 });

/** Every kind counted, then cut to `capOf(kind)`; the six scope counts, zeros included. */
export function countAndCap(results: Record<string, SearchHit[]>, capOf: (kind: string) => number) {
    const counts: Record<string, number> = {};
    const scopes = zeroScopes();
    const cut: Record<string, SearchHit[]> = {};
    for (const [kind, hits] of Object.entries(results)) {
        counts[kind] = hits.length;
        scopes.all += hits.length;
        for (const hit of hits) {
            const s = scopeOf(kind, hit);
            if (s) scopes[s] += 1;
        }
        cut[kind] = hits.slice(0, capOf(kind));
    }
    return { results: cut, counts, scopes };
}
