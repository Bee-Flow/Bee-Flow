import { describe, expect, it } from 'vitest';
import { activeMore, moreGroups, moreLit, morePlaces, pinnedMore, type ActivePlace, type MoreAccess } from './morePlaces';

/** The one list behind More: the menu, the overview page and the search all draw it. */
const t = (_key: string, fallback?: string) => fallback ?? '';
const ALL: MoreAccess = { meetings: true, apps: true, forms: true, webpages: true, approvals: true, learning: true, simpleMode: false, isMobile: false };
const NONE: MoreAccess = { ...ALL, meetings: false, apps: false, forms: false, webpages: false, approvals: false, learning: false };
const ids = (access: MoreAccess) => morePlaces(t, access).map((p) => p.id);

describe('what is behind More', () => {
    it('lists everything in a fixed order for someone who has everything', () => {
        expect(ids(ALL)).toEqual(['meetings', 'apps', 'forms', 'webpages', 'approvals', 'learning']);
    });

    it('holds no Help: that is a section of Settings', () => {
        expect(ids(NONE)).toEqual([]);
    });

    it.each(['meetings', 'apps', 'forms', 'webpages', 'approvals', 'learning'] as const)('leaves %s out for someone without it', (id) => {
        expect(ids({ ...ALL, [id]: false })).not.toContain(id);
    });

    it('leaves Meetings out in Simple Mode, and the pages for a computer out on a phone', () => {
        expect(ids({ ...ALL, simpleMode: true })).not.toContain('meetings');
        expect(ids({ ...ALL, isMobile: true })).toEqual(['meetings', 'apps', 'forms', 'approvals']);
    });

    it('may all be kept in the menu', () => {
        expect(morePlaces(t, ALL).filter((p) => !p.pinnable).map((p) => p.id)).toEqual([]);
    });

    it('has two groups; one with nothing in it has no heading', () => {
        expect(moreGroups(t, morePlaces(t, ALL)).map((g) => g.label)).toEqual(['For your work', 'Learn']);
        expect(moreGroups(t, morePlaces(t, { ...NONE, learning: true })).map((g) => g.label)).toEqual(['Learn']);
    });

    it('draws what is kept in the order of More, and only what this person still has', () => {
        expect(pinnedMore(morePlaces(t, ALL), ['learning', 'meetings']).map((p) => p.id)).toEqual(['meetings', 'learning']);
        expect(pinnedMore(morePlaces(t, { ...ALL, meetings: false }), ['learning', 'meetings']).map((p) => p.id)).toEqual(['learning']);
    });
});

describe('which of it is on screen, and what is lit', () => {
    it.each<[string, ActivePlace]>([
        ['toolbox', 'overview'], ['meetings', 'meetings'], ['apps', 'apps'], ['appRun', 'apps'],
        ['forms', 'forms'], ['formView', 'forms'], ['webpages', 'webpages'],
    ])('%s is %s', (currentPage, id) => {
        expect(activeMore({ currentPage })).toBe(id);
    });

    it.each(['agents', 'documents', 'cowork', 'projects', 'studio', 'notFound'])('%s is not behind More', (currentPage) => {
        expect(activeMore({ currentPage })).toBeNull();
    });

    it('names Approvals as the place on the Studio address of Approvals, and no place on the rest of Studio', () => {
        expect(activeMore({ currentPage: 'studio', studioSection: 'approvals' })).toBe('approvals');
        expect(activeMore({ currentPage: 'studio', studioSection: 'agents' })).toBeNull();
    });

    it('tells the Learning Center and Help from the other sections of Settings', () => {
        const settings = (settingsTab: string) => activeMore({ currentPage: 'settings', showSettings: true, settingsTab });
        expect(settings('learning')).toBe('learning');
        expect(settings('help_support')).toBeNull();
        expect(settings('memory')).toBeNull();
    });

    it('lights the kept row, else More, Approvals included', () => {
        const kept = pinnedMore(morePlaces(t, ALL), ['meetings', 'approvals']);
        expect(moreLit('meetings', kept)).toEqual({ pinned: 'meetings', more: false });
        expect(moreLit('forms', kept)).toEqual({ pinned: null, more: true });
        expect(moreLit('overview', kept)).toEqual({ pinned: null, more: true });
        expect(moreLit('approvals', kept)).toEqual({ pinned: 'approvals', more: false });
        expect(moreLit('approvals', [])).toEqual({ pinned: null, more: true });
        expect(moreLit(null, kept)).toEqual({ pinned: null, more: false });
    });
});
