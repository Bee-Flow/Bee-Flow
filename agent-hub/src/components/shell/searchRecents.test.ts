/**
 * Recent search terms: per-user scoped storage with an allow-listed shape
 * (array of strings). Corrupt or mis-shaped state degrades to "no recents" —
 * the overlay must render either way.
 *
 * Run: cd agent-hub && npx vitest run src/components/shell/searchRecents.test.js
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { loadRecent, saveRecent } from './searchRecents';
import scopedStorage, { setCurrentUser } from '../../utils/scopedStorage';

const KEY = 'beeflow.search.recent';

beforeEach(() => {
    localStorage.clear();
    setCurrentUser('search-test-user');
});
afterEach(() => {
    localStorage.clear();
    setCurrentUser(null);
});

describe('recent searches', () => {
    it('returns [] on corrupt JSON', () => {
        scopedStorage.setItem(KEY, '["unterminated');
        expect(loadRecent()).toEqual([]);
    });

    it('returns [] when the stored shape is not an array', () => {
        scopedStorage.setItem(KEY, '{"0":"sneaky object"}');
        expect(loadRecent()).toEqual([]);
    });

    it('drops non-string entries from a mixed array', () => {
        scopedStorage.setItem(KEY, '["invoice", 7, null, "offboarding"]');
        expect(loadRecent()).toEqual(['invoice', 'offboarding']);
    });

    it('saveRecent de-dupes, prepends and caps the list', () => {
        ['a', 'b', 'c', 'd', 'e'].forEach(saveRecent);
        expect(saveRecent('b')).toEqual(['b', 'e', 'd', 'c', 'a']);
        expect(saveRecent('f')).toEqual(['f', 'b', 'e', 'd', 'c']); // capped at 5
        expect(loadRecent()).toEqual(['f', 'b', 'e', 'd', 'c']);
    });

    it('is per-user: another account sees no recents', () => {
        saveRecent('confidential term');
        setCurrentUser('other-user');
        expect(loadRecent()).toEqual([]);
    });
});

describe('what was opened from the search', () => {
    it('keeps the newest five, each once, with only what opening it again needs', async () => {
        const { loadRecentItems, saveRecentItem } = await import('./searchRecents');
        for (let n = 0; n < 7; n++) saveRecentItem('documents', { id: `d${n}`, name: `Doc ${n}`, snippet: 'private words', updatedAt: '2026-11-30' });
        saveRecentItem('documents', { id: 'd3', name: 'Doc 3' });
        const items = loadRecentItems();
        expect(items.map((i) => i.hit.id)).toEqual(['d3', 'd6', 'd5', 'd4', 'd2']);
        expect(items[1].hit).toEqual({ id: 'd6', name: 'Doc 6' });
    });

    it('reads a corrupt or mis-shaped store as nothing', async () => {
        const { loadRecentItems } = await import('./searchRecents');
        scopedStorage.setItem('beeflow.search.opened', '[{"kind":1},"x",{"kind":"documents","hit":{"id":"d1"}}]');
        expect(loadRecentItems()).toEqual([{ kind: 'documents', hit: { id: 'd1' } }]);
    });
});
