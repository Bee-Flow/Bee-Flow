import { describe, expect, it } from 'vitest';
import { activeMore, moreGroups, moreLit, morePlaces, pinnedMore, type ActivePlace, type MoreAccess } from './morePlaces';

/** The one list behind More: the menu, the overview page and the search all draw it. */
const t = (_key: string, fallback?: string) => fallback ?? '';
const ALL: MoreAccess = { meetings: true, tasks: true, apps: true, forms: true, webpages: true, approvals: true, learning: true, simpleMode: false, isMobile: false };
const NONE: MoreAccess = { ...ALL, meetings: false, tasks: false, apps: false, forms: false, webpages: false, approvals: false, learning: false };
const ids = (access: MoreAccess) => morePlaces(t, access).map((p) => p.id);

describe('what is behind More', () => {
    it('lists everything in a fixed order for someone who has everything', () => {
        expect(ids(ALL)).toEqual(['tasks', 'meetings', 'apps', 'forms', 'webpages', 'approvals', 'learning']);
    });

    it('holds no Help: that is a section of Settings', () => {
        expect(ids(NONE)).toEqual([]);
    });

    it.each(['tasks', 'meetings', 'apps', 'forms', 'webpages', 'approvals', 'learning'] as const)('leaves %s out for someone without it', (id) => {
        expect(ids({ ...ALL, [id]: false })).not.toContain(id);
    });

    it('leaves Meetings out in the person\'s own Simple Mode, and the pages for a computer out on a phone', () => {
        expect(ids({ ...ALL, simpleMode: true })).not.toContain('meetings');
        expect(ids({ ...ALL, isMobile: true })).toEqual(['tasks', 'meetings', 'apps', 'forms', 'approvals']);
    });

    it('marks the places that hold many things: their row in the menu opens a list', () => {
        expect(morePlaces(t, ALL).filter((p) => p.list).map((p) => p.id)).toEqual(['meetings', 'apps', 'forms', 'webpages']);
    });

    it('may all be kept in the menu', () => {
        expect(morePlaces(t, ALL).filter((p) => !p.pinnable).map((p) => p.id)).toEqual([]);
    });

    it('has two groups; one with nothing in it has no heading', () => {
        expect(moreGroups(t, morePlaces(t, ALL)).map((g) => g.label)).toEqual(['For your work', 'Learn']);
        expect(moreGroups(t, morePlaces(t, { ...NONE, learning: true })).map((g) => g.label)).toEqual(['Learn']);
    });

    it('draws what is kept in the order of More, and only what this person still has', () => {
        expect(pinnedMore(morePlaces(t, ALL), ['learning', 'apps']).map((p) => p.id)).toEqual(['apps', 'learning']);
        expect(pinnedMore(morePlaces(t, { ...ALL, apps: false }), ['learning', 'apps']).map((p) => p.id)).toEqual(['learning']);
    });
});

describe('which of it is on screen, and what is lit', () => {
    it.each<[string, ActivePlace]>([
        ['toolbox', 'overview'], ['apps', 'apps'], ['appRun', 'apps'],
        ['forms', 'forms'], ['formView', 'forms'], ['webpages', 'webpages'],
    ])('%s is %s', (currentPage, id) => {
        expect(activeMore({ currentPage })).toBe(id);
    });

    it.each(['agents', 'documents', 'cowork', 'projects', 'studio', 'notFound'])('%s is not behind More', (currentPage) => {
        expect(activeMore({ currentPage })).toBeNull();
    });

    it('names Approvals as the place on the Studio address of Approvals, and no place on the rest of Studio', () => {
        expect(activeMore({ currentPage: 'studio', studioSection: 'approvals' })).toBe('approvals');
        expect(activeMore({ currentPage: 'projects', pathname: '/app/tasks/board' })).toBe('tasks');
        expect(activeMore({ currentPage: 'projects', pathname: '/app/projects' })).toBeNull();
        // The Agents page is drawn above Projects: then Agents is where you are, not Tasks.
        expect(activeMore({ currentPage: 'projects', pathname: '/app/tasks', showMarketplace: true })).toBeNull();
        expect(activeMore({ currentPage: 'meetings' })).toBe('meetings');
        expect(activeMore({ currentPage: 'studio', studioSection: 'agents' })).toBeNull();
    });

    it('tells the Learning Center and Help from the other sections of Settings', () => {
        const settings = (settingsTab: string) => activeMore({ currentPage: 'settings', showSettings: true, settingsTab });
        expect(settings('learning')).toBe('learning');
        expect(settings('help_support')).toBeNull();
        expect(settings('memory')).toBeNull();
    });

    it('lights the kept row, else More, Approvals included', () => {
        const kept = pinnedMore(morePlaces(t, ALL), ['apps', 'approvals']);
        expect(moreLit('apps', kept)).toEqual({ pinned: 'apps', more: false });
        expect(moreLit('forms', kept)).toEqual({ pinned: null, more: true });
        expect(moreLit('overview', kept)).toEqual({ pinned: null, more: true });
        expect(moreLit('approvals', kept)).toEqual({ pinned: 'approvals', more: false });
        expect(moreLit('approvals', [])).toEqual({ pinned: null, more: true });
        expect(moreLit(null, kept)).toEqual({ pinned: null, more: false });
    });
});
