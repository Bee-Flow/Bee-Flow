import { describe, expect, it } from 'vitest';
import { buildGroups, scopeCounts, targetOf, type SearchGroupView } from './searchGroups';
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

describe('the Toolbox scope (every item of the Toolbox is found)', () => {
    const TOOLBOX = {
        tooShort: false, errors: [], searched: [], scopes: { all: 0, chats: 0, meetings: 0, documents: 0, projects: 0, tasks: 0 },
        scope: { chats: null, projects: null, project: null },
        results: {
            toolboxApps: [{ id: 'a1', name: 'Invoice check' }],
            forms: [{ id: 'f1', name: 'Invoice request' }],
            webpages: [{ id: 'w1', name: 'Invoice status' }],
            automations: [{ id: 'au1', name: 'Invoice flow' }],
        },
    } as never;

    it('counts the published apps, the forms and the webpages, and Studio keeps only its own kinds', () => {
        expect(scopeCounts(TOOLBOX)).toMatchObject({ toolbox: 3, studio: 1 });
        expect(sections(buildGroups(TOOLBOX, [], 'toolbox'))).toEqual(['toolboxApps', 'forms', 'webpages']);
    });

    it('counts under All what All lists: the apps and forms matched here come on top of the server\'s count', () => {
        // The server counted the webpage and the automation; it never sees the app and the form.
        const answer = { ...(TOOLBOX as object), scopes: { all: 2, chats: 0, meetings: 0, documents: 0, projects: 0, tasks: 0 } } as never;
        expect(scopeCounts(answer).all).toBe(4);
        expect(scopeCounts(answer, [{ id: 'c9', name: 'Older chat' }])).toMatchObject({ all: 5, chats: 1 });
    });

    it('opens each where the Toolbox opens it: an app to run, a form to fill in, a webpage to view', () => {
        expect(targetOf('toolboxApps', { id: 'a1', name: 'Invoice check' })).toEqual({ type: 'page', page: 'apps/a1' });
        expect(targetOf('forms', { id: 'f1', name: 'Invoice request' })).toEqual({ type: 'page', page: 'forms/f1' });
        expect(targetOf('webpages', { id: 'w1', name: 'Invoice status' })).toEqual({ type: 'page', page: 'webpages/w1' });
    });

    it('is an address the result page can name', () => {
        expect(readSearchPageAddress('?q=invoice&scope=toolbox').scope).toBe('toolbox');
    });
});
