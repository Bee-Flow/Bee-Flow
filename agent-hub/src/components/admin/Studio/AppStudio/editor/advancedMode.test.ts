import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCurrentUser } from '@/utils/scopedStorage';
import { getAdvancedMode, setAdvancedMode, useAdvancedMode } from './advancedMode';

describe('advancedMode', () => {
    beforeEach(() => { localStorage.clear(); setCurrentUser(null); setAdvancedMode(false); });
    afterEach(() => { setCurrentUser(null); setAdvancedMode(false); });

    it('is off by default', () => {
        setCurrentUser('u1');
        expect(getAdvancedMode()).toBe(false);
        expect(renderHook(() => useAdvancedMode()).result.current[0]).toBe(false);
    });

    it('is remembered per user', () => {
        setCurrentUser('u1');
        setAdvancedMode(true);
        expect(localStorage.getItem('beeflow:u1:appStudioAdvanced')).toBe('1');
        setCurrentUser('u2');
        expect(getAdvancedMode()).toBe(false);
        setCurrentUser('u1');
        expect(getAdvancedMode()).toBe(true);
    });

    it('keeps two mounted consumers in step', () => {
        setCurrentUser('u1');
        const a = renderHook(() => useAdvancedMode());
        const b = renderHook(() => useAdvancedMode());
        act(() => a.result.current[1](true));
        expect(a.result.current[0]).toBe(true);
        expect(b.result.current[0]).toBe(true);
        act(() => setAdvancedMode(false));
        expect(a.result.current[0]).toBe(false);
        expect(b.result.current[0]).toBe(false);
    });

    it('lives in memory without a user and writes nothing', () => {
        const hook = renderHook(() => useAdvancedMode());
        act(() => hook.result.current[1](true));
        expect(hook.result.current[0]).toBe(true);
        expect(getAdvancedMode()).toBe(true);
        expect(localStorage.length).toBe(0);
    });
});
