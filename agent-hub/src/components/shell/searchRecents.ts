import type { SearchHit } from '../../api/queries/shellSearch';
import scopedStorage from '../../utils/scopedStorage';

/**
 * Recent search terms for the search overlay.
 *
 * Per-user data (they show what someone was looking for), so they live in
 * user-scoped storage rather than on a device key a colleague on the same
 * browser would inherit. The pre-scoping bare `beeflow.search.recent` key is
 * moved into the user scope once by the storageMigrations pass.
 *
 * Shape is allow-listed: an array of strings. Corrupt JSON, a stored object
 * or mixed entries degrade to "no recents" — the overlay renders either way.
 */

const RECENT_KEY = 'beeflow.search.recent';
const MAX_RECENT = 5;

export const loadRecent = (): string[] => {
    const stored = scopedStorage.getJSON<string[]>(RECENT_KEY, []);
    return Array.isArray(stored) ? stored.filter((t: string) => typeof t === 'string') : [];
};

export const saveRecent = (term: string): string[] => {
    const next = [term, ...loadRecent().filter((t: string) => t !== term)].slice(0, MAX_RECENT);
    scopedStorage.setJSON(RECENT_KEY, next);
    return next;
};

/**
 * What this person opened from the search, for the start of the overlay ("Recently opened"). Only what opening it
 * again needs and its name: no excerpt, no meta. Same storage and the same forgiving read as the terms.
 */
export interface RecentItem { kind: string; hit: SearchHit }

const ITEMS_KEY = 'beeflow.search.opened';
const MAX_ITEMS = 5;
const isItem = (x: unknown): x is RecentItem => !!x && typeof x === 'object'
    && typeof (x as RecentItem).kind === 'string' && typeof (x as RecentItem).hit?.id === 'string';

export const loadRecentItems = (): RecentItem[] => {
    const stored = scopedStorage.getJSON<unknown[]>(ITEMS_KEY, []);
    return Array.isArray(stored) ? stored.filter(isItem) : [];
};

export const saveRecentItem = (kind: string, hit: SearchHit): RecentItem[] => {
    // Only what opening it again needs and its name (an absent field is not stored).
    const { id, name, chatKind, threadType, agentId, projectId, itemType, docType } = hit;
    const kept: SearchHit = { id, name, chatKind, threadType, agentId, projectId, itemType, docType };
    const next = [{ kind, hit: kept }, ...loadRecentItems().filter((i) => !(i.kind === kind && i.hit.id === hit.id))].slice(0, MAX_ITEMS);
    scopedStorage.setJSON(ITEMS_KEY, next);
    return next;
};
