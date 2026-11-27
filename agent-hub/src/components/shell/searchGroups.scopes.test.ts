// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildGroups, scopeCounts, type SearchGroupView } from './searchGroups';
import { readSearchPageAddress, searchPageAddress } from '../search/searchPageAddress';

/**
 * The search narrows to Agents, Assignments and Studio too (LOSS-AUDIT 2.18):
 * their chips count the rows, and choosing one lists only those sections.
 */
const ANSWER = {
    tooShort: false, errors: [], searched: [], scopes: { all: 5, chats: 0, meetings: 0, documents: 1, projects: 0, tasks: 0 },
    scope: { chats: null, projects: null, project: null },
    results: {
        documents: [{ id: 'd1', name: 'Lease' }],
        agents: [{ id: 'a1', name: 'Legal reviewer' }],
        coworkTasks: [{ id: 'c1', name: 'Weekly report' }],
        automations: [{ id: 'w1', name: 'Invoice flow' }],
        datatables: [{ id: 't1', name: 'Invoices' }],
    },
} as never;

const sections = (views: SearchGroupView[]) => views.map(({ def }) => def.key);

describe('the Agents, Assignments and Studio scopes', () => {
    it('are counted from the rows, next to the six the server counts', () => {
        expect(scopeCounts(ANSWER)).toMatchObject({ all: 5, documents: 1, agents: 1, assignments: 1, studio: 2 });
    });

    it('each narrow the list to their own sections', () => {
        expect(sections(buildGroups(ANSWER, [], 'agents'))).toEqual(['agents']);
        expect(sections(buildGroups(ANSWER, [], 'assignments'))).toEqual(['coworkTasks']);
        expect(sections(buildGroups(ANSWER, [], 'studio'))).toEqual(['automations', 'datatables']);
        expect(buildGroups(ANSWER, [], 'all')).toHaveLength(5);
    });

    it('agents have "Show all" on the Agents page', () => {
        expect(buildGroups(ANSWER, [], 'agents')[0].def.listPage).toBe('agents');
    });

    it('survive in the result page address', () => {
        expect(searchPageAddress('lease', null, 'studio')).toBe('/app/search?q=lease&scope=studio');
        expect(readSearchPageAddress('?q=lease&scope=studio').scope).toBe('studio');
        expect(readSearchPageAddress('?q=lease&scope=nope').scope).toBe('all');
    });
});
