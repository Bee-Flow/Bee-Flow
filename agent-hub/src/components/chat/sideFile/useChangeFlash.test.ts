import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useChangeFlash, { FLASH_MS } from './useChangeFlash';
import type { FileVersion } from './fileVersions';

/**
 * The changed objects of a new version are outlined for two seconds: when the version arrives while the panel shows
 * the file, and when the panel opened by itself on it. The two seconds count from when the page is on screen.
 */
const MAP = { selectable: true, pages: [] };
const v = (version: number, changed: string[] = []): FileVersion => ({ name: 'Deck.pptx', version, key: `users/u1/Deck.${version}.pptx`, changed });

describe('useChangeFlash', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('a panel that opened by itself on a new version outlines what it changed, once the page is visible', () => {
        const { result, rerender } = renderHook(({ visible }) => useChangeFlash(v(3, ['s2/2', 's4/bg']), { arrived: 3 }, visible ? MAP : undefined), { initialProps: { visible: false } });
        expect(result.current).toEqual(['s2/2', 's4/bg']);
        act(() => { vi.advanceTimersByTime(FLASH_MS * 3); });
        expect(result.current).toEqual(['s2/2', 's4/bg']);
        rerender({ visible: true });
        act(() => { vi.advanceTimersByTime(FLASH_MS); });
        expect(result.current).toEqual([]);
    });

    it('a panel opened by hand outlines nothing; a newer version arriving while open does', () => {
        const { result, rerender } = renderHook(({ shown }) => useChangeFlash(shown, { }, MAP), { initialProps: { shown: v(2, ['s1/2']) } });
        expect(result.current).toEqual([]);
        rerender({ shown: v(3, ['s3/4']) });
        expect(result.current).toEqual(['s3/4']);
        act(() => { vi.advanceTimersByTime(FLASH_MS); });
        expect(result.current).toEqual([]);
    });
});
