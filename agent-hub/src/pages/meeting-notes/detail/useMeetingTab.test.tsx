import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import useMeetingTab from './useMeetingTab';
import { searchWithTab, tabFromSearch } from './meetingTabs';

describe('the meeting tab in the address', () => {
    beforeEach(() => window.history.replaceState(null, '', '/app/meetings/m1'));

    it('opens the tab the address names, so a reload or a shared link lands on it', () => {
        window.history.replaceState(null, '', '/app/meetings/m1?tab=transcript');
        const { result } = renderHook(() => useMeetingTab());
        expect(result.current.tab).toBe('transcript');
    });

    it('writes the chosen tab into the address without adding a history entry, and Notes leaves it out', () => {
        const before = window.history.length;
        const { result } = renderHook(() => useMeetingTab());
        act(() => result.current.setTab('insights'));
        expect(window.location.search).toBe('?tab=insights');
        act(() => result.current.setTab('notes'));
        expect(window.location.search).toBe('');
        expect(window.history.length).toBe(before);
    });

    it('takes the tab of the meeting that opens next from its own address', () => {
        const { result } = renderHook(() => useMeetingTab());
        act(() => result.current.setTab('recording'));
        window.history.replaceState(null, '', '/app/meetings/m2');
        act(() => result.current.resetFromAddress());
        expect(result.current.tab).toBe('notes');
    });

    it('ignores a tab it does not know, and keeps the other query parameters', () => {
        expect(tabFromSearch('?tab=nonsense')).toBe('notes');
        expect(searchWithTab('?a=1&tab=insights', 'transcript')).toBe('?a=1&tab=transcript');
    });
});
