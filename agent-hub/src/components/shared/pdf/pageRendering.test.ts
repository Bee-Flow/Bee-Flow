import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageDpr, screenDpr } from './pageRendering';

afterEach(() => { vi.unstubAllGlobals(); });

describe('pageRendering: how sharp a page is drawn', () => {
    it('draws at the screen\'s density, but no sharper than 2', () => {
        vi.stubGlobal('devicePixelRatio', 1.5);
        expect(screenDpr()).toBe(1.5);
        vi.stubGlobal('devicePixelRatio', 3);
        expect(screenDpr()).toBe(2);
    });

    it('lowers the density of a page zoomed in so far that it would pass the pixel cap', () => {
        expect(pageDpr(2, 800, 1100)).toBe(2);
        const dpr = pageDpr(2, 4000, 5600);
        expect(dpr).toBeLessThan(2);
        expect(4000 * dpr * 5600 * dpr).toBeLessThanOrEqual(16 * 1024 * 1024 + 1);
    });
});
