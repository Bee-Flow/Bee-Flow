import { describe, it, expect } from 'vitest';
import { matchAppRoute, pageFromPath, mobilePageKey, isPageAllowedOnMobile } from './appRoutes';
import { resolveNavigationTarget } from './navigationTargets';

// Meetings is a place of its own in the hub shell (/app/meetings), not a
// Studio section. Every older address forwards there, and every page name the
// app speaks for it (including the Studio form the meeting page itself writes)
// lands there.

const DESKTOP = { isMobile: false, isConsumerAccount: false, currentPathname: '/app' };
const go = (page: string, ctx = DESKTOP) => resolveNavigationTarget(page, {}, ctx).path;

describe('Meetings route', () => {
    it('renders the library and one meeting at /app/meetings[/<id>]', () => {
        expect(matchAppRoute('/app/meetings')).toMatchObject({ page: 'meetings', redirect: null });
        expect(matchAppRoute('/app/meetings/m1')).toMatchObject({ page: 'meetings', params: { meetingId: 'm1' }, redirect: null });
        expect(pageFromPath('/app/meetings/new')).toBe('meetings');
    });

    it.each([
        ['/app/meeting-notes', '/app/meetings'],
        ['/app/meeting-notes/m1', '/app/meetings/m1'],
        ['/app/studio/meeting-notes', '/app/meetings'],
        ['/app/studio/meeting-notes/m1', '/app/meetings/m1'],
        ['/app/studio/meeting-notes/new', '/app/meetings/new'],
    ])('forwards %s to %s', (from, to) => {
        expect(matchAppRoute(from).redirect).toBe(to);
    });

    it.each([
        ['meetings', '/app/meetings'],
        ['meetings/m1', '/app/meetings/m1'],
        ['meetingNotes', '/app/meetings'],
        ['meeting-notes/m1', '/app/meetings/m1'],
        ['studio/meeting-notes', '/app/meetings'],
        ['studio/meeting-notes/m1', '/app/meetings/m1'],
        ['studio/meetingNotes', '/app/meetings'],
        ['studio:meetingNotes:m1', '/app/meetings/m1'],
    ])('the page name %s opens %s', (page, path) => {
        expect(go(page)).toBe(path);
    });

    it('keeps replace when the meeting page rewrites its own address', () => {
        expect(resolveNavigationTarget('studio/meeting-notes/m2', { replace: true }, DESKTOP).replace).toBe(true);
    });

    it('opens on a phone too: Meetings is one of the places a member uses every week', () => {
        expect(isPageAllowedOnMobile(mobilePageKey('meetings/m1'))).toBe(true);
        expect(isPageAllowedOnMobile(mobilePageKey('meeting-notes/m1'))).toBe(true);
        expect(go('meetings', { ...DESKTOP, isMobile: true })).toBe('/app/meetings');
        expect(go('documents', { ...DESKTOP, isMobile: true })).toBe('/app/documents');
    });
});
