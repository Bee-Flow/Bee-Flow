import { describe, expect, it } from 'vitest';
import { isImportedSource, sourceBadge } from './sourceBadge';

const t = (_key: string | undefined, fallback?: unknown) => String(fallback ?? '');

describe('the source badge', () => {
    it('names every way a meeting comes in, Teams included', () => {
        expect(['teams', 'gmeet', 'talk', 'talk-auto', 'nextcloud', 'recording', 'upload'].map((s) => sourceBadge(s, t)?.label))
            .toEqual(['Teams', 'Meet', 'Talk', 'Talk', 'Nextcloud', 'Recording', 'Uploaded']);
    });

    it('says a Talk meeting was imported automatically', () => {
        expect(sourceBadge('talk-auto', t)?.title).toBe('Imported automatically');
        expect(sourceBadge('talk', t)?.title).toBeUndefined();
    });

    it('badges only what another service brought in, not the usual recording or upload', () => {
        expect(['teams', 'gmeet', 'talk', 'talk-auto', 'nextcloud'].every(isImportedSource)).toBe(true);
        expect(['recording', 'upload', 'whatever', undefined, null].some(isImportedSource)).toBe(false);
    });

    it('draws nothing for an unknown source', () => {
        expect(sourceBadge('whatever', t)).toBeNull();
        expect(sourceBadge(undefined, t)).toBeNull();
    });
});
