import { describe, expect, it, vi } from 'vitest';
import { createPageBitmapCache, type PageBitmap } from './pageBitmapCache';

/** A bitmap of `w` x `h` pixels whose close() is watched. */
function bitmap(w: number, h: number): PageBitmap & { close: ReturnType<typeof vi.fn<() => void>> } {
    return { source: document.createElement('canvas'), width: w, height: h, close: vi.fn<() => void>() };
}

const key = (page: number, cssWidth = 100) => ({ page, cssWidth, rotation: 0, dpr: 1 });

describe('pageBitmapCache', () => {
    it('gives back what was put under the same page, width, rotation and dpr only', () => {
        const cache = createPageBitmapCache(1_000);
        const b = bitmap(10, 10);
        cache.put(key(1), b);
        expect(cache.get(key(1))).toBe(b);
        expect(cache.get(key(1, 120))).toBeNull();
        expect(cache.get({ ...key(1), rotation: 90 })).toBeNull();
        expect(cache.get({ ...key(1), dpr: 2 })).toBeNull();
        expect(cache.get(key(2))).toBeNull();
    });

    it('evicts the least recently used beyond its pixel budget and closes what it evicts', () => {
        const cache = createPageBitmapCache(300);
        const one = bitmap(10, 10);
        const two = bitmap(10, 10);
        const three = bitmap(10, 10);
        cache.put(key(1), one);
        cache.put(key(2), two);
        cache.put(key(3), three);
        // Page 1 was used last: page 2 is now the oldest.
        expect(cache.get(key(1))).toBe(one);
        cache.put(key(4), bitmap(10, 10));
        expect(cache.get(key(2))).toBeNull();
        expect(two.close).toHaveBeenCalledTimes(1);
        expect(one.close).not.toHaveBeenCalled();
        expect(three.close).not.toHaveBeenCalled();
        expect(cache.pixels()).toBe(300);
    });

    it('keeps one bitmap larger than the whole budget, alone', () => {
        const cache = createPageBitmapCache(100);
        const small = bitmap(5, 5);
        const big = bitmap(20, 20);
        cache.put(key(1), small);
        cache.put(key(2), big);
        expect(small.close).toHaveBeenCalled();
        expect(cache.get(key(2))).toBe(big);
    });

    it('closes the bitmap a new one replaces, and everything on clear', () => {
        const cache = createPageBitmapCache(1_000);
        const old = bitmap(10, 10);
        const next = bitmap(10, 10);
        const other = bitmap(10, 10);
        cache.put(key(1), old);
        cache.put(key(1), next);
        cache.put(key(2), other);
        expect(old.close).toHaveBeenCalledTimes(1);
        expect(cache.pixels()).toBe(200);
        cache.clear();
        expect(next.close).toHaveBeenCalledTimes(1);
        expect(other.close).toHaveBeenCalledTimes(1);
        expect(cache.pixels()).toBe(0);
        expect(cache.get(key(1))).toBeNull();
    });

    it('offers the sharpest bitmap of a page at any width as a stand-in', () => {
        const cache = createPageBitmapCache(100_000);
        const narrow = bitmap(10, 14);
        const wide = bitmap(30, 42);
        cache.put(key(1, 100), narrow);
        cache.put(key(1, 300), wide);
        cache.put({ ...key(1, 500), rotation: 90 }, bitmap(70, 50));
        cache.put(key(2, 900), bitmap(90, 120));
        expect(cache.closest(1, 0)).toBe(wide);
        expect(cache.closest(3, 0)).toBeNull();
    });
});
