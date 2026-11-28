import { describe, expect, it } from 'vitest';
import { initialsOf, isUnnamedSpeaker, meetingPeople } from './meetingPeople';

const t = (_key: string | undefined, fallback?: unknown, params?: unknown) =>
    String(fallback ?? '').replace(/\{(\w+)\}/g, (_, k) => String((params as Record<string, unknown> | undefined)?.[k] ?? ''));

describe('the people of a meeting', () => {
    it('lists the speakers, then attendees the transcript never heard, each once', () => {
        const people = meetingPeople({ speakers: [{ id: 'Anna de Vries' }, { id: 'S2' }], attendees: ['anna de vries', 'Ilse Verbeek'] }, t);
        expect(people.map((p) => p.name)).toEqual(['Anna de Vries', 'Speaker 2', 'Ilse Verbeek']);
        expect(people[1].unnamed).toBe(true);
    });

    it('knows a voice nobody named', () => {
        expect(['S1', 'Speaker 2', 'speaker_3', 'Guest-1', 'Unknown'].every(isUnnamedSpeaker)).toBe(true);
        expect(isUnnamedSpeaker('Sandra')).toBe(false);
    });

    it('writes initials without the Dutch tussenvoegsels', () => {
        const [anna, two] = meetingPeople({ speakers: [{ id: 'Anna de Vries' }, { id: 'S2' }] }, t);
        expect(initialsOf(anna)).toBe('AV');
        expect(initialsOf(two)).toBe('2');
    });
});
