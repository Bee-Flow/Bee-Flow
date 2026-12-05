import { Package } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import type { MoreAccess } from '@/authedApp/morePlaces';
import { matchPlaces, searchPlaces, startPlaces } from './searchPlaces';

/** The search finds the places of the menu: by name, and by the words people look for them by. */
const t = (_key: string, fallback?: string) => fallback ?? '';
const MORE: MoreAccess = { meetings: true, tasks: false, apps: true, forms: true, webpages: true, approvals: true, learning: true, simpleMode: false, isMobile: false };
const ids = (query: string, access = {}) => matchPlaces(searchPlaces(t, access), query).map((p) => p.id);

describe('the places of the menu in the search', () => {
    it('finds a place by its name, the best match first', () => {
        expect(ids('settings')[0]).toBe('settings');
        expect(ids('proj')).toEqual(['projects']);
        expect(ids('mem')).toEqual(['settings-memory']);
    });

    it('finds a place by a word for what it holds, in English and Dutch', () => {
        expect(ids('password')).toContain('settings-account');
        expect(ids('wachtwoord')).toContain('settings-account');
        expect(ids('donker')).toContain('settings-appearance');
        expect(ids('gmail')).toContain('settings-connections');
    });

    it('finds a place by its description from three letters on, below a match on the name', () => {
        const places = [
            { id: 'a', label: 'Modules', where: 'Admin', Icon: Package, page: 'admin/modules', words: [], description: 'Optional extensions.' },
            { id: 'b', label: 'Extensions', where: 'Admin', Icon: Package, page: 'admin/x', words: [] },
        ];
        expect(matchPlaces(places, 'extens').map((p) => p.id)).toEqual(['b', 'a']);
        expect(matchPlaces(places, 'op').map((p) => p.id)).toEqual([]);
    });

    it('offers a gated place only to someone who has it', () => {
        expect(ids('meetings')).not.toContain('meetings');
        expect(ids('meetings', { more: MORE })).toContain('meetings');
        expect(ids('studio')).toEqual([]);
        expect(ids('studio', { studioPage: 'studio/start' })).toEqual(['studio']);
        expect(ids('admin')).toEqual([]);
        expect(ids('admin', { admin: true })).toEqual(['admin']);
        expect(ids('proj', { projects: false })).toEqual([]);
    });

    it('finds everything behind More, and says it is there', () => {
        const found = (query: string) => matchPlaces(searchPlaces(t, { more: MORE }), query)[0];
        expect(found('webpage')).toMatchObject({ id: 'webpages', where: 'More' });
        expect(found('toepassingen')).toMatchObject({ id: 'apps', where: 'More' });
        expect(found('goedkeuren')).toMatchObject({ id: 'approvals', where: 'More' });
        expect(found('leercentrum')).toMatchObject({ id: 'learning', label: 'Learning Center', where: 'More' });
        expect(found('overzicht')).toMatchObject({ id: 'more', page: 'toolbox' });
    });

    it('has Help for everyone', () => {
        expect(ids('hulp')).toEqual(['help']);
    });

    it('matches nothing on one letter, and says where a section of Settings is', () => {
        expect(ids('s')).toEqual([]);
        expect(searchPlaces(t).find((p) => p.id === 'settings-memory')?.where).toBe('Settings');
    });

    it('starts with the places a member goes most', () => {
        expect(startPlaces(searchPlaces(t)).map((p) => p.id)).toEqual(['new-chat', 'documents', 'projects', 'cowork', 'settings']);
        expect(startPlaces(searchPlaces(t, { more: MORE })).map((p) => p.id)).toEqual(['new-chat', 'documents', 'projects', 'meetings', 'learning', 'cowork', 'settings']);
    });
});
