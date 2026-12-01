import {
    AppWindow, BookOpen, Bot, ClipboardList, FileText, FolderKanban, Globe, ListChecks, MessageSquare, Mic, Package, Repeat, Sparkles, Table2, Workflow,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ScopeCounts, SearchAnswer, SearchHit, SearchScopeKey } from '../../api/queries/shellSearch';
import { segmentForSection } from '../admin/Studio/studioRoutes';

/**
 * What the search shows of an answer of GET /api/search
 * (server/routes/globalSearch.mts), and where a row opens. Pure: the overlay
 * and the result page render it, the tests read it.
 *
 * The server names KINDS; the search shows SECTIONS, and above them always
 * the same six SCOPES (All, Chats, Meetings, Documents, Projects, Tasks) with
 * their counts, then Agents, Assignments, Toolbox (the published apps and forms,
 * matched in the browser by components/shell/useToolboxSearch.ts, and the
 * webpages) and Studio (the Studio kinds) while they have matches. A section lists one or more kinds: Meetings is the meeting
 * notes and the meetings filed in projects, Documents the library and the
 * documents and files of projects, Tasks the project tasks. The server lists
 * each item once (server usecases/globalSearchMerge.mts) and counts the six;
 * the other three are counted here, from the rows.
 */

/** A scope chip: the six the server counts, and the four counted from the rows. */
export type SearchFilterKey = SearchScopeKey | 'agents' | 'assignments' | 'toolbox' | 'studio';
export type FilterCounts = Record<SearchFilterKey, number>;

/** One kind a section lists, narrowed to some project item types. */
interface SearchSource {
    kind: string;
    itemTypes?: readonly string[];
}

export interface SearchGroupDef {
    key: string;
    sources: readonly SearchSource[];
    /** The server kinds this section lists (for "Could not search …"). */
    kinds: readonly string[];
    /** The scope chip it belongs to. */
    scope: Exclude<SearchFilterKey, 'all'>;
    labelKey: string;
    label: string;
    Icon: LucideIcon;
    /** The page that lists all of them ("Show all"), when there is one. */
    listPage?: string;
}

/** Studio sections whose id differs from the search kind. */
const SECTION_FOR_KIND: Record<string, string> = { automations: 'aiTasks' };
const studioPage = (kind: string, id?: string) => `studio/${segmentForSection(SECTION_FOR_KIND[kind] || kind)}${id ? `/${id}` : ''}`;

const group = (def: Omit<SearchGroupDef, 'kinds'>): SearchGroupDef => ({ ...def, kinds: def.sources.map((s) => s.kind) });
const studioGroup = (key: string, labelKey: string, label: string, Icon: LucideIcon) =>
    group({ key, sources: [{ kind: key }], scope: 'studio', labelKey, label, Icon, listPage: studioPage(key) });

export const SEARCH_GROUPS: readonly SearchGroupDef[] = [
    group({ key: 'projects', sources: [{ kind: 'projects' }], scope: 'projects', labelKey: 'search.group.projects', label: 'Projects', Icon: FolderKanban, listPage: 'projects' }),
    group({
        key: 'meetings', sources: [{ kind: 'meetingNotes' }, { kind: 'projectItems', itemTypes: ['meeting'] }], scope: 'meetings',
        labelKey: 'find.scope.meetings', label: 'Meetings', Icon: Mic, listPage: 'meetings',
    }),
    group({ key: 'chats', sources: [{ kind: 'chats' }, { kind: 'projectChats' }], scope: 'chats', labelKey: 'search.group.chats', label: 'Chats', Icon: MessageSquare }),
    group({
        key: 'documents', sources: [{ kind: 'documents' }, { kind: 'projectItems', itemTypes: ['document', 'notebook', 'file'] }], scope: 'documents',
        labelKey: 'search.group.documents', label: 'Documents', Icon: FileText, listPage: 'documents',
    }),
    group({ key: 'tasks', sources: [{ kind: 'projectItems', itemTypes: ['task'] }], scope: 'tasks', labelKey: 'find.scope.tasks', label: 'Tasks', Icon: ListChecks }),
    group({ key: 'agents', sources: [{ kind: 'agents' }], scope: 'agents', labelKey: 'search.group.agents', label: 'Agents', Icon: Bot, listPage: 'agents' }),
    group({ key: 'coworkTasks', sources: [{ kind: 'coworkTasks' }], scope: 'assignments', labelKey: 'find.group.assignments', label: 'Assignments', Icon: Repeat, listPage: 'cowork' }),
    // Apps (the Toolbox until 2026-11-29): what was made to be used. An app opens to run (its Studio row, for a builder, opens to edit).
    group({ key: 'toolboxApps', sources: [{ kind: 'toolboxApps' }], scope: 'toolbox', labelKey: 'toolbox.tab.apps', label: 'Applications', Icon: AppWindow, listPage: 'apps' }),
    group({ key: 'forms', sources: [{ kind: 'forms' }], scope: 'toolbox', labelKey: 'toolbox.tab.forms', label: 'Forms', Icon: ClipboardList, listPage: 'forms' }),
    group({ key: 'webpages', sources: [{ kind: 'webpages' }], scope: 'toolbox', labelKey: 'toolbox.tab.webpages', label: 'Webpages', Icon: Globe, listPage: 'webpages' }),
    studioGroup('automations', 'search.group.automations', 'Automations', Workflow),
    studioGroup('datatables', 'studio.tab.datatables', 'Datatables', Table2),
    studioGroup('apps', 'more_menu.search_studio_apps', 'Apps in Studio', AppWindow),
    studioGroup('skills', 'search.group.skills', 'Skills', Sparkles),
    studioGroup('knowledge', 'search.group.knowledge', 'Knowledge bases', BookOpen),
    studioGroup('solutions', 'search.group.solutions', 'Solutions', Package),
];

/** The six scope chips, always in this order. */
export const SEARCH_SCOPES: ReadonlyArray<{ key: SearchScopeKey; labelKey: string; label: string }> = [
    { key: 'all', labelKey: 'search.filter_all', label: 'All' },
    { key: 'chats', labelKey: 'search.group.chats', label: 'Chats' },
    { key: 'meetings', labelKey: 'find.scope.meetings', label: 'Meetings' },
    { key: 'documents', labelKey: 'search.group.documents', label: 'Documents' },
    { key: 'projects', labelKey: 'search.group.projects', label: 'Projects' },
    { key: 'tasks', labelKey: 'find.scope.tasks', label: 'Tasks' },
];

/** The chips after the six, each shown only while it has matches (or is the one chosen). */
export const EXTRA_SCOPES: ReadonlyArray<{ key: Exclude<SearchFilterKey, SearchScopeKey>; labelKey: string; label: string }> = [
    { key: 'agents', labelKey: 'search.group.agents', label: 'Agents' },
    { key: 'assignments', labelKey: 'find.group.assignments', label: 'Assignments' },
    { key: 'toolbox', labelKey: 'more_menu.search_apps_forms', label: 'Apps and forms' },
    { key: 'studio', labelKey: 'find.scope.studio', label: 'Studio' },
];

const NO_COUNTS: ScopeCounts = { all: 0, chats: 0, meetings: 0, documents: 0, projects: 0, tasks: 0 };

/** The kinds that are matched here in the browser: the server's All does not count them. */
const MATCHED_HERE: ReadonlySet<string> = new Set(['toolboxApps', 'forms']);

/**
 * The chip counts of an answer: the server's six, and Agents, Assignments, Toolbox and Studio counted from the rows;
 * zeros while there is none. All is everything the list under it shows.
 */
export const scopeCounts = (answer: SearchAnswer | null, extraChats: SearchHit[] = []): FilterCounts => {
    const base = answer?.scopes || NO_COUNTS;
    const counted = { agents: 0, assignments: 0, toolbox: 0, studio: 0 };
    let here = 0;
    for (const view of buildGroups(answer)) {
        if (MATCHED_HERE.has(view.def['key'])) here += view.rows.length;
        const { scope } = view.def;
        if (scope === 'agents' || scope === 'assignments' || scope === 'toolbox' || scope === 'studio') counted[scope] += view.rows.length;
    }
    const all = base.all + extraChats.length + here;
    return { ...base, all, chats: base.chats + extraChats.length, ...counted };
};

/** A scope a result page address may name. */
export const FILTER_KEYS: readonly SearchFilterKey[] = ['all', 'chats', 'meetings', 'documents', 'projects', 'tasks', 'agents', 'assignments', 'toolbox', 'studio'];

/** A row with the section it is listed under and its place in the keyboard order. */
export interface SearchRow { group: string; kind: string; hit: SearchHit; idx: number }
export interface SearchGroupView { def: SearchGroupDef; rows: SearchRow[]; /** How many it holds when `rows` is the first few of them. */ total?: number }

/** The sections a server kind is listed under. */
const groupsOfKind = (kind: string): SearchGroupDef[] => SEARCH_GROUPS.filter((g) => g.kinds.includes(kind));
/** The section a row of a kind is listed under (project items by their type). */
export function groupOfRow(kind: string, hit: SearchHit): SearchGroupDef | undefined {
    return SEARCH_GROUPS.find((g) => g.sources.some((s) => s.kind === kind && (!s.itemTypes || s.itemTypes.includes(String(hit.itemType || '')))));
}

/**
 * The sections with rows, in SEARCH_GROUPS order, each row numbered for the
 * keyboard. `extraChats` are the hits of "Search older chats", added after the
 * first answer's chats. `scope` narrows to one scope's sections.
 */
export function buildGroups(answer: SearchAnswer | null, extraChats: SearchHit[] = [], scope: SearchFilterKey | string = 'all', cap = 0): SearchGroupView[] {
    const results = answer?.results || {};
    const views: SearchGroupView[] = [];
    let idx = 0;
    for (const def of SEARCH_GROUPS) {
        if (scope !== 'all' && def.scope !== scope) continue;
        const all = rowsOf(def, results, extraChats);
        if (all.length === 0) continue;
        // `cap`: under "All" each section shows its first few, so every section is in sight; its scope shows the rest.
        const rows = cap > 0 && scope === 'all' ? all.slice(0, cap) : all;
        for (const row of rows) row.idx = idx++;
        views.push({ def, rows, total: all.length });
    }
    return views;
}

/** One section's rows, each hit once. */
function rowsOf(def: SearchGroupDef, results: Record<string, SearchHit[]>, extraChats: SearchHit[]): SearchRow[] {
    const seen = new Set<string>();
    const rows: SearchRow[] = [];
    for (const { kind, itemTypes } of def.sources) {
        const hits = kind === 'chats' ? [...(results.chats || []), ...extraChats] : (results[kind] || []);
        for (const hit of hits) {
            if (itemTypes && !itemTypes.includes(String(hit.itemType || ''))) continue;
            if (seen.has(hit.id)) continue;
            seen.add(hit.id);
            rows.push({ group: def.key, kind, hit, idx: 0 });
        }
    }
    return rows;
}

/** The sections the answer searched (for "Searched: …"), and the ones that failed. */
export function groupKeys(kinds: string[] | undefined, openable: (group: SearchGroupDef) => boolean = () => true): string[] {
    const keys = new Set<string>();
    for (const kind of kinds || []) for (const g of groupsOfKind(kind)) keys.add(g.key);
    return SEARCH_GROUPS.filter((g) => keys.has(g.key) && openable(g)).map((g) => g.key);
}

/**
 * Whether the person has anywhere to open a section: the Studio sections need Studio, Webpages the place behind More.
 * What they cannot open is not named when the search says what it looked in.
 */
export function openableGroups(places: ReadonlyArray<{ id: string }>): (group: SearchGroupDef) => boolean {
    const has = (id: string) => places.some((p) => p.id === id);
    return (group) => (group.scope === 'studio' ? has('studio') : group.key === 'webpages' ? has('webpages') : true);
}

const ITEM_TAB: Record<string, string> = { task: 'tasks', document: 'documents', notebook: 'notebooks', meeting: 'meetings', file: 'knowledge' };

/** What opening a row does. */
export type SearchTarget =
    | { type: 'chat'; result: { kind: 'agent' | 'direct'; id: string; agent_id: string } }
    | { type: 'thread'; thread: { id: string; type: string; agentId: string | null } }
    | { type: 'agent'; agentId: string }
    | { type: 'page'; page: string };

const page = (path: string): SearchTarget => ({ type: 'page', page: path });

/** Per member kind; every other kind is a Studio section. */
const TARGETS: Record<string, (hit: SearchHit) => SearchTarget | null> = {
    chats: (hit) => (hit.chatKind === 'direct'
        ? { type: 'chat', result: { kind: 'direct', id: hit.id, agent_id: '' } }
        : { type: 'chat', result: { kind: 'agent', id: hit.id, agent_id: String(hit.agentId || '') } }),
    projectChats: (hit) => {
        if (hit.chatKind === 'shared' && hit.threadType) return { type: 'thread', thread: { id: hit.id, type: hit.threadType, agentId: hit.agentId ?? null } };
        return hit.projectId ? page(`projects/${hit.projectId}/chats/${hit.id}`) : null;
    },
    documents: (hit) => page(hit.docType === 'notebook' ? `notebooks/${hit.id}` : `documents/${hit.id}`),
    projects: (hit) => page(`projects/${hit.id}`),
    projectItems: (hit) => {
        if (!hit.projectId) return null;
        const tab = ITEM_TAB[hit.itemType || ''];
        return page(tab ? `projects/${hit.projectId}/${tab}/${hit.id}` : `projects/${hit.projectId}`);
    },
    meetingNotes: (hit) => page(`meetings/${hit.id}`),
    agents: (hit) => ({ type: 'agent', agentId: hit.id }),
    coworkTasks: (hit) => page(`cowork/${hit.id}`),
    toolboxApps: (hit) => page(`apps/${hit.id}`),
    forms: (hit) => page(`forms/${hit.id}`),
    webpages: (hit) => page(`webpages/${hit.id}`),
};

export function targetOf(kind: string, hit: SearchHit): SearchTarget | null {
    const own = TARGETS[kind];
    if (own) return own(hit);
    return groupsOfKind(kind).length ? page(studioPage(kind, hit.id)) : null;
}
