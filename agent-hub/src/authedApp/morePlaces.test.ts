import { describe, expect, it } from 'vitest';
import { activeMore, moreGroups, moreLit, morePlaces, pinnedMore, type MoreAccess, type MoreId } from './morePlaces';

/** The one list behind More: the menu, the overview page and the search all draw it. */
const t = (_key: string, fallback?: string) => fallback ?? '';
const ALL: MoreAccess = { meetings: true, apps: true, forms: true, webpages: true, approvals: true, learning: true, simpleMode: false, isMobile: false };
const NONE: MoreAccess = { ...ALL, meetings: false, apps: false, forms: false, webpages: false, approvals: false, learning: false };
const ids = (access: MoreAccess) => morePlaces(t, access).map((p) => p.id);

describe('what is behind More', () => {
    it('lists everything in a fixed order for someone who has everything', () => {
        expect(ids(ALL)).toEqual(['meetings', 'apps', 'forms', 'webpages', 'approvals', 'learning', 'help']);
    });

    it('is never empty: everyone has Help', () => {
        expect(ids(NONE)).toEqual(['help']);
    });

    it.each(['meetings', 'apps', 'forms', 'webpages', 'approvals', 'learning'] as const)('leaves %s out for someone without it', (id) => {
        expect(ids({ ...ALL, [id]: false })).not.toContain(id);
    });

    it('leaves Meetings out in Simple Mode, and the pages for a computer out on a phone', () => {
        expect(ids({ ...ALL, simpleMode: true })).not.toContain('meetings');
        expect(ids({ ...ALL, isMobile: true })).toEqual(['meetings', 'apps', 'forms', 'approvals', 'help']);
    });

    it('may all be kept in the menu but Help', () => {
        expect(morePlaces(t, ALL).filter((p) => !p.pinnable).map((p) => p.id)).toEqual(['help']);
    });

    it('has two groups; one with nothing in it has no heading', () => {
        expect(moreGroups(t, morePlaces(t, ALL)).map((g) => g.label)).toEqual(['For your work', 'Learn and help']);
        expect(moreGroups(t, morePlaces(t, NONE)).map((g) => g.label)).toEqual(['Learn and help']);
    });

    it('draws what is kept in the order of More, and only what this person still has', () => {
        expect(pinnedMore(morePlaces(t, ALL), ['learning', 'meetings']).map((p) => p.id)).toEqual(['meetings', 'learning']);
        expect(pinnedMore(morePlaces(t, { ...ALL, meetings: false }), ['learning', 'meetings']).map((p) => p.id)).toEqual(['learning']);
    });
});

describe('which of it is on screen, and what is lit', () => {
    it.each<[string, MoreId | 'overview']>([
        ['toolbox', 'overview'], ['meetings', 'meetings'], ['apps', 'apps'], ['appRun', 'apps'],
        ['forms', 'forms'], ['formView', 'forms'], ['webpages', 'webpages'],
    ])('%s is %s', (currentPage, id) => {
        expect(activeMore({ currentPage })).toBe(id);
    });

    it.each(['agents', 'documents', 'cowork', 'projects', 'studio', 'notFound'])('%s is not behind More', (currentPage) => {
        expect(activeMore({ currentPage })).toBeNull();
    });

    it('tells the Learning Center and Help from the other sections of Settings', () => {
        const settings = (settingsTab: string) => activeMore({ currentPage: 'settings', showSettings: true, settingsTab });
        expect(settings('learning')).toBe('learning');
        expect(settings('help_support')).toBe('help');
        expect(settings('memory')).toBeNull();
    });

    it('lights the kept row, else More; Approvals that are not kept light neither (Cowork does)', () => {
        const kept = pinnedMore(morePlaces(t, ALL), ['meetings', 'approvals']);
        expect(moreLit('meetings', kept)).toEqual({ pinned: 'meetings', more: false });
        expect(moreLit('forms', kept)).toEqual({ pinned: null, more: true });
        expect(moreLit('overview', kept)).toEqual({ pinned: null, more: true });
        expect(moreLit('approvals', kept)).toEqual({ pinned: 'approvals', more: false });
        expect(moreLit('approvals', [])).toEqual({ pinned: null, more: false });
        expect(moreLit(null, kept)).toEqual({ pinned: null, more: false });
    });
});
