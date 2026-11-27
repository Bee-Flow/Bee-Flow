import {
    AppWindow, BookOpen, Bot, FileText, FolderKanban, Globe, ListChecks, MessageSquare, Mic, Package, Repeat, Sparkles, Table2, Workflow,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { SearchAnswer, SearchHit } from '../../api/queries/shellSearch';
import { segmentForSection } from '../admin/Studio/studioRoutes';

/**
 * What the search overlay shows of an answer of GET /api/search
 * (server/routes/globalSearch.mts), and where a row opens. Pure: the overlay
 * renders it, the tests read it.
 *
 * The server names kinds; the overlay shows GROUPS. They are the same except
 * for Chats, which is the member's own chats and their projects' chats in one
 * list (a chat of their own shared into a project is listed once).
 */

export interface SearchGroupDef {
    key: string;
    /** The server kinds this group lists, in order. */
    kinds: string[];
    labelKey: string;
    label: string;
    Icon: LucideIcon;
    /** The page that lists all of them ("Show all"), when there is one. */
    listPage?: string;
}

/** Studio sections whose id differs from the search kind. */
const SECTION_FOR_KIND: Record<string, string> = { automations: 'aiTasks' };
const studioPage = (kind: string, id?: string) => `studio/${segmentForSection(SECTION_FOR_KIND[kind] || kind)}${id ? `/${id}` : ''}`;

export const SEARCH_GROUPS: readonly SearchGroupDef[] = [
    { key: 'chats', kinds: ['chats', 'projectChats'], labelKey: 'search.group.chats', label: 'Chats', Icon: MessageSquare },
    { key: 'documents', kinds: ['documents'], labelKey: 'search.group.documents', label: 'Documents', Icon: FileText, listPage: 'documents' },
    { key: 'projects', kinds: ['projects'], labelKey: 'search.group.projects', label: 'Projects', Icon: FolderKanban, listPage: 'projects' },
    { key: 'projectItems', kinds: ['projectItems'], labelKey: 'search.group.project_items', label: 'In projects', Icon: ListChecks },
    { key: 'meetingNotes', kinds: ['meetingNotes'], labelKey: 'search.group.meeting_notes', label: 'Meeting notes', Icon: Mic, listPage: studioPage('meetingNotes') },
    { key: 'agents', kinds: ['agents'], labelKey: 'search.group.agents', label: 'Agents', Icon: Bot },
    { key: 'coworkTasks', kinds: ['coworkTasks'], labelKey: 'search.group.cowork_tasks', label: 'Cowork tasks', Icon: Repeat, listPage: 'cowork' },
    { key: 'automations', kinds: ['automations'], labelKey: 'search.group.automations', label: 'Automations', Icon: Workflow, listPage: studioPage('automations') },
    { key: 'datatables', kinds: ['datatables'], labelKey: 'search.group.datatables', label: 'Tables', Icon: Table2, listPage: studioPage('datatables') },
    { key: 'apps', kinds: ['apps'], labelKey: 'search.group.apps', label: 'Apps', Icon: AppWindow, listPage: studioPage('apps') },
    { key: 'webpages', kinds: ['webpages'], labelKey: 'search.group.webpages', label: 'Web pages', Icon: Globe, listPage: studioPage('webpages') },
    { key: 'skills', kinds: ['skills'], labelKey: 'search.group.skills', label: 'Skills', Icon: Sparkles, listPage: studioPage('skills') },
    { key: 'knowledge', kinds: ['knowledge'], labelKey: 'search.group.knowledge', label: 'Knowledge bases', Icon: BookOpen, listPage: studioPage('knowledge') },
    { key: 'solutions', kinds: ['solutions'], labelKey: 'search.group.solutions', label: 'Solutions', Icon: Package, listPage: studioPage('solutions') },
];

/** A row with the group it is listed under and its place in the keyboard order. */
export interface SearchRow { group: string; kind: string; hit: SearchHit; idx: number }
export interface SearchGroupView { def: SearchGroupDef; rows: SearchRow[] }

/** The group a server kind is listed under. */
export const groupOfKind = (kind: string): SearchGroupDef | undefined => SEARCH_GROUPS.find((g) => g.kinds.includes(kind));

/**
 * The groups with rows, in SEARCH_GROUPS order, each row numbered for the
 * keyboard. `extraChats` are the hits of "Search older chats", added after the
 * first answer's chats. `only` narrows to one group (the filter).
 */
export function buildGroups(answer: SearchAnswer | null, extraChats: SearchHit[] = [], only = 'all'): SearchGroupView[] {
    const results = answer?.results || {};
    const views: SearchGroupView[] = [];
    let idx = 0;
    for (const def of SEARCH_GROUPS) {
        if (only !== 'all' && only !== def.key) continue;
        const rows = rowsOf(def, results, extraChats);
        if (rows.length === 0) continue;
        for (const row of rows) row.idx = idx++;
        views.push({ def, rows });
    }
    return views;
}

/** One group's rows, each hit once (an own chat can also be a project's chat). */
function rowsOf(def: SearchGroupDef, results: Record<string, SearchHit[]>, extraChats: SearchHit[]): SearchRow[] {
    const seen = new Set<string>();
    const rows: SearchRow[] = [];
    for (const kind of def.kinds) {
        const hits = kind === 'chats' ? [...(results.chats || []), ...extraChats] : (results[kind] || []);
        for (const hit of hits) {
            if (seen.has(hit.id)) continue;
            seen.add(hit.id);
            rows.push({ group: def.key, kind, hit, idx: 0 });
        }
    }
    return rows;
}

/** The groups the answer searched (for "Searched: …"), and the ones that failed. */
export function groupKeys(kinds: string[] | undefined): string[] {
    const keys = new Set<string>();
    for (const kind of kinds || []) {
        const g = groupOfKind(kind);
        if (g) keys.add(g.key);
    }
    return SEARCH_GROUPS.filter((g) => keys.has(g.key)).map((g) => g.key);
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
    agents: (hit) => ({ type: 'agent', agentId: hit.id }),
    coworkTasks: (hit) => page(`cowork/${hit.id}`),
};

export function targetOf(kind: string, hit: SearchHit): SearchTarget | null {
    const own = TARGETS[kind];
    if (own) return own(hit);
    return groupOfKind(kind) ? page(studioPage(kind, hit.id)) : null;
}
