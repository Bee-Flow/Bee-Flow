import { describe, it, expect } from 'vitest';
import { asUtcInstant } from './versionDate';

describe('asUtcInstant', () => {
    it('reads a timestamp without a zone as UTC', () => {
        expect(asUtcInstant('2026-12-04T10:00:00')).toBe('2026-12-04T10:00:00Z');
        expect(asUtcInstant('2026-12-04 10:00:00.123')).toBe('2026-12-04 10:00:00.123Z');
        expect(asUtcInstant('2026-12-04T10:00')).toBe('2026-12-04T10:00Z');
    });

    it('leaves a timestamp that names its zone alone', () => {
        expect(asUtcInstant('2026-12-04T10:00:00Z')).toBe('2026-12-04T10:00:00Z');
        expect(asUtcInstant('2026-12-04T10:00:00.000z')).toBe('2026-12-04T10:00:00.000z');
        expect(asUtcInstant('2026-12-04T11:00:00+01:00')).toBe('2026-12-04T11:00:00+01:00');
        expect(asUtcInstant('2026-12-04T05:00:00-0500')).toBe('2026-12-04T05:00:00-0500');
        expect(new Date(asUtcInstant('2026-12-04T10:00:00Z') as string).toISOString()).toBe('2026-12-04T10:00:00.000Z');
    });

    it('passes empty values, numbers and dates through', () => {
        const d = new Date(0);
        expect(asUtcInstant(null)).toBeNull();
        expect(asUtcInstant('')).toBe('');
        expect(asUtcInstant(5)).toBe(5);
        expect(asUtcInstant(d)).toBe(d);
    });
});
