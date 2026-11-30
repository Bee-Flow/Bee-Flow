import { describe, expect, it } from 'vitest';
import { matchPlaces, searchPlaces, startPlaces } from './searchPlaces';

/** The search finds the places of the menu: by name, and by the words people look for them by. */
const t = (_key: string, fallback?: string) => fallback ?? '';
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

    it('offers a gated place only to someone who has it', () => {
        expect(ids('meetings')).not.toContain('meetings');
        expect(ids('meetings', { meetings: true })).toContain('meetings');
        expect(ids('studio')).toEqual([]);
        expect(ids('studio', { studio: true })).toEqual(['studio']);
    });

    it('matches nothing on one letter, and says where a section of Settings is', () => {
        expect(ids('s')).toEqual([]);
        expect(searchPlaces(t).find((p) => p.id === 'settings-memory')?.where).toBe('Settings');
    });

    it('starts with the places a member goes most', () => {
        expect(startPlaces(searchPlaces(t)).map((p) => p.id)).toEqual(['new-chat', 'documents', 'projects', 'cowork', 'settings']);
    });
});
