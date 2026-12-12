import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import { flushFailureText, saveFailureNeedsChoice } from './saveFailure';

/** The English default with its values filled in, as the translation context answers without a dictionary. */
const t = ((_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(values?.[k] ?? ''))) as TranslateFn;

describe('a save that did not land, said to the person', () => {
    it('every caller that flushes says the kind in plain words, never the hook or the browser text', () => {
        expect(flushFailureText({ error: 'Failed to fetch', kind: 'offline' }, t)).toBe('Not saved: the server cannot be reached. Your changes are kept in this tab.');
        expect(flushFailureText({ error: 'screens[0] is missing a name', kind: 'invalid' }, t)).toBe('Not saved: something in the app needs fixing first.');
        expect(flushFailureText({ error: 'This app was changed somewhere else.' }, t)).toBe('Not saved. Your changes are kept in this tab.');
    });

    it('only a conflict asks the person to choose again', () => {
        expect(saveFailureNeedsChoice('conflict')).toBe(true);
        expect(saveFailureNeedsChoice('part_conflict')).toBe(true);
        for (const kind of ['offline', 'server', 'too_large', 'refused', 'invalid', 'managed', null] as const) {
            expect(saveFailureNeedsChoice(kind)).toBe(false);
        }
    });
});
