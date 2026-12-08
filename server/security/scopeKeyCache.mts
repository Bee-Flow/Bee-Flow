/**
 * A short-lived cache of unwrapped keys (./scopeKeys.mts): at most 60 seconds per entry, least recently used out
 * first.
 *
 * THE CACHE OWNS ITS BUFFERS. `set` keeps a copy and `get` hands out a copy, so no caller ever holds the buffer an
 * entry is made of. An entry that expires or is pushed out is zeroed, which is safe for exactly that reason: a key a
 * caller is still sealing with is never the buffer that gets wiped. A caller may clear its own copy when it is done.
 *
 * An entry is filed under the key id AND how the key was reached (through the organisation's root key, or through
 * one member's grant). A key a member unlocked is therefore never served to a caller without that member's session.
 */

import { envCap } from '../utils/envNumber.mts';

/** How long an unwrapped key may stay in memory. */
export const KEY_CACHE_TTL_MS = 60_000;

/** `SCOPE_KEY_CACHE_MAX`: how many unwrapped keys the cache holds at most (default 2000; 0 sets no limit, entries still expire). */
export function keyCacheMax(): number {
    return envCap('SCOPE_KEY_CACHE_MAX', 2000);
}

export interface KeyCache {
    /** A copy of the cached key, or null. */
    get: (id: string) => Buffer | null;
    /** Keep a copy of `key`. */
    set: (id: string, key: Buffer) => void;
    /** Drop every entry whose id starts with `prefix` (all of them without one). */
    drop: (prefix?: string) => void;
    size: () => number;
}

export function makeKeyCache({ ttlMs = KEY_CACHE_TTL_MS, max = keyCacheMax, now = Date.now }: { ttlMs?: number; max?: number | (() => number); now?: () => number } = {}): KeyCache {
    const entries = new Map<string, { at: number; key: Buffer }>();
    const limit = (): number => (typeof max === 'function' ? max() : max);
    let writes = 0;
    const evict = (id: string): void => {
        const hit = entries.get(id);
        if (!hit) return;
        entries.delete(id);
        hit.key.fill(0);
    };
    return {
        get(id) {
            const hit = entries.get(id);
            if (!hit) return null;
            if (now() - hit.at > ttlMs) {
                evict(id);
                return null;
            }
            // Most recently used last, so the first entry of the map is the one to push out.
            entries.delete(id);
            entries.set(id, hit);
            return Buffer.from(hit.key);
        },
        set(id, key) {
            evict(id);
            const cap = limit();
            while (cap > 0 && entries.size >= cap) {
                const oldest = entries.keys().next().value;
                if (oldest === undefined) break;
                evict(oldest);
            }
            entries.set(id, { at: now(), key: Buffer.from(key) });
            // An entry nobody asks for again is never seen by `get`: wipe what has expired every so many writes.
            if (++writes % 256 === 0) {
                for (const [other, hit] of [...entries]) if (now() - hit.at > ttlMs) evict(other);
            }
        },
        drop(prefix) {
            for (const id of [...entries.keys()]) if (prefix === undefined || id.startsWith(prefix)) evict(id);
        },
        size: () => entries.size,
    };
}
