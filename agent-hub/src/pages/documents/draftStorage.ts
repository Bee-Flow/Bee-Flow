// Where an unsaved document draft is kept for the tab: in sessionStorage under
// the signed-in user's scoped key (utils/scopedStorage), so a second account
// signed in on the same tab never sees, restores or saves the first one's
// text, and sign-out (clearUser) sweeps it with the user's other keys.
//
// Drafts from before this scoping were kept under a bare key that does not say
// whose they are. They are dropped, not adopted: restoring one into the account
// that happens to read it first could save one person's text as another's.

import { getCurrentUser, scopedKey } from '../../utils/scopedStorage';
import { logger } from '../../utils/logger';

/** The two kinds of document draft: the typed text, and the settings panel's choices. */
export type DraftKind = 'document-draft' | 'document-settings-draft';

const KINDS: DraftKind[] = ['document-draft', 'document-settings-draft'];

/** Remove every bare (unscoped) document draft in this tab. */
export function dropUnscopedDrafts(): void {
    try {
        const bare: string[] = [];
        for (let i = 0; i < sessionStorage.length; i++) {
            const k = sessionStorage.key(i);
            if (k && KINDS.some((kind) => k.startsWith(`${kind}:`))) bare.push(k);
        }
        for (const k of bare) sessionStorage.removeItem(k);
    } catch (err) { logger.debug('storage unavailable: nothing to drop', err); }
}

/** The storage key of a draft for the signed-in user; null when nobody is signed in. */
export function draftStorageKey(kind: DraftKind, documentId: string): string | null {
    const user = getCurrentUser();
    return user ? scopedKey(user, `${kind}:${documentId}`) : null;
}

/** The stored draft text, or null (none, nobody signed in, or storage unavailable). */
export function readDraftItem(kind: DraftKind, documentId: string): string | null {
    dropUnscopedDrafts();
    const key = draftStorageKey(kind, documentId);
    if (!key) return null;
    try { return sessionStorage.getItem(key); } catch { return null; }
}

/** Keep `value` as the draft, or remove the draft when `value` is null. Without a signed-in user nothing is kept. */
export function writeDraftItem(kind: DraftKind, documentId: string, value: string | null): void {
    dropUnscopedDrafts();
    const key = draftStorageKey(kind, documentId);
    if (!key) return;
    try {
        if (value === null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, value);
    } catch (err) { logger.debug('storage unavailable: the pending copy in memory remains', err); }
}
