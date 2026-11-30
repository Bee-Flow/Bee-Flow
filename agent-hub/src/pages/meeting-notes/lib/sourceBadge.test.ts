import { describe, expect, it } from 'vitest';
import { sourceBadge } from './sourceBadge';

const t = (_key: string | undefined, fallback?: unknown) => String(fallback ?? '');

describe('the source badge', () => {
    it('names every way a meeting comes in, Teams included', () => {
        expect(['teams', 'gmeet', 'talk', 'talk-auto', 'nextcloud', 'recording', 'upload'].map((s) => sourceBadge(s, t)?.label))
            .toEqual(['Teams', 'Meet', 'Talk', 'Talk', 'Nextcloud', 'Recording', 'Upload']);
    });

    it('says a Talk meeting was imported automatically', () => {
        expect(sourceBadge('talk-auto', t)?.title).toBe('Imported automatically');
        expect(sourceBadge('talk', t)?.title).toBeUndefined();
    });

    it('draws nothing for an unknown source', () => {
        expect(sourceBadge('whatever', t)).toBeNull();
        expect(sourceBadge(undefined, t)).toBeNull();
    });
});
