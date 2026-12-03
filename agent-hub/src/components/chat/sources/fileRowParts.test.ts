import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import { fileWhen } from './fileRowParts';

const t = ((_key: string, fallback?: string, vars?: Record<string, unknown>) =>
    (fallback ?? _key).replace(/\{(\w+)\}/g, (_m, k: string) => String(vars?.[k] ?? ''))) as TranslateFn;

/** When a version was made, in the clock of the language on screen: English is written the British way. */
describe('when a file version was made', () => {
    const now = new Date(2026, 11, 3, 18, 0);
    const at = new Date(2026, 11, 3, 16, 52).toISOString();

    it('English on screen reads a 24-hour clock, as the rest of the product\'s English', () => {
        expect(fileWhen(at, t, 'en', now)).toBe('today 16:52');
        expect(fileWhen(at, t, 'en-GB', now)).toBe('today 16:52');
    });

    it('Dutch reads its own clock', () => {
        expect(fileWhen(at, t, 'nl', now)).toBe('today 16:52');
    });

    it('a locale that writes a 12-hour clock keeps it', () => {
        expect(fileWhen(at, t, 'en-US', now)).toMatch(/04:52\s?PM/);
    });
});
