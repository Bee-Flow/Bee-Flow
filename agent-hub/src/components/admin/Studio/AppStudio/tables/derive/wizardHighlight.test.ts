import { describe, expect, it } from 'vitest';

import { highlightParts, nearlyUnique } from './wizardModel';

const hits = (text: string, found: unknown[]) => highlightParts(text, found).filter((p) => p.hit).map((p) => p.text);
const hitAt = (text: string, found: unknown[]) => highlightParts(text, found).findIndex((p) => p.hit);

describe('highlightParts', () => {
    it('marks a number where it stands on its own, not inside a longer number or code', () => {
        const text = 'TORV 310.02 SWITCH 2POL WHITE';
        const parts = highlightParts(text, [2]);
        expect(parts.map((p) => p.text).join('')).toBe(text);
        expect(parts[hitAt(text, [2]) - 1].text.endsWith('SWITCH ')).toBe(true);
    });

    it('takes the value with a unit after it and skips a code that starts with it', () => {
        const parts = highlightParts('VNT 448-5V SOCKET 16A 4P', [4, 16]);
        expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(['16', '4']);
        expect(parts.map((p) => p.text).join('')).toBe('VNT 448-5V SOCKET 16A 4P');
        expect(parts[parts.length - 1]).toEqual({ text: 'P', hit: false });
    });

    it('falls back to the first place when the value only stands inside something', () => {
        expect(hits('AB123', ['123'])).toEqual(['123']);
    });
});

describe('nearlyUnique', () => {
    it('is true when each of the most frequent values stands in one row', () => {
        expect(nearlyUnique(Array.from({ length: 20 }, (_v, i) => ({ value: `v${i}`, count: 1 })))).toBe(true);
        expect(nearlyUnique([{ value: 'a', count: 5 }, ...Array.from({ length: 19 }, (_v, i) => ({ value: `v${i}`, count: 1 }))])).toBe(false);
        expect(nearlyUnique([{ value: 'a', count: 1 }])).toBe(false);
    });
});
