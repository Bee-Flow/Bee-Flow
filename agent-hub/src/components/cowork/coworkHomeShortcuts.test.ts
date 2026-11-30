// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { homeShortcut } from './coworkHomeShortcuts';

describe('homeShortcut', () => {
    it('lists the assignments for the word the screens use, and for the old word', () => {
        for (const text of ['show my assignments', 'toon mijn opdrachten', 'Opdrachten', 'show my tasks', 'toon mijn taken']) {
            expect(homeShortcut(text), text).toBe('tasks');
        }
    });

    it('greets, and leaves a real request to Bee', () => {
        expect(homeShortcut('Hoi, Bee!')).toBe('greeting');
        expect(homeShortcut('make an assignment that sends me the news')).toBeUndefined();
    });
});
