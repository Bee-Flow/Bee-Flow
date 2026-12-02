import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import scopedStorage, { setCurrentUser } from '@/utils/scopedStorage';
import { useStoredSwitch } from './useStoredSwitch';

describe('useStoredSwitch', () => {
    beforeEach(() => {
        localStorage.clear();
        setCurrentUser('user-1');
    });

    it('starts with the fallback while nothing was chosen', () => {
        expect(renderHook(() => useStoredSwitch('imageSwitchOn')).result.current[0]).toBe(false);
        expect(renderHook(() => useStoredSwitch('other', true)).result.current[0]).toBe(true);
    });

    it('keeps the choice for the next chat and the next visit', () => {
        const first = renderHook(() => useStoredSwitch('imageSwitchOn'));
        act(() => first.result.current[1](true));
        expect(first.result.current[0]).toBe(true);
        first.unmount();
        expect(renderHook(() => useStoredSwitch('imageSwitchOn')).result.current[0]).toBe(true);
    });

    it('keeps switching off as well', () => {
        scopedStorage.setItem('imageSwitchOn', 'true');
        const hook = renderHook(() => useStoredSwitch('imageSwitchOn'));
        act(() => hook.result.current[1](false));
        expect(renderHook(() => useStoredSwitch('imageSwitchOn')).result.current[0]).toBe(false);
    });

    it('is per person', () => {
        const hook = renderHook(() => useStoredSwitch('imageSwitchOn'));
        act(() => hook.result.current[1](true));
        setCurrentUser('user-2');
        expect(renderHook(() => useStoredSwitch('imageSwitchOn')).result.current[0]).toBe(false);
    });
});
