import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Suggestion } from '@/api/queries/suggestions';
import usePendingSuggestionMarks from './usePendingSuggestionMarks';

const sug = (id: string, status: string, quote: string) => ({ id, status, anchor: { quote } }) as unknown as Suggestion;

describe('open suggestions are marked in the page while their panel is closed', () => {
    it('marks the open ones as soon as the page opens with them waiting', () => {
        const highlightSuggestions = vi.fn();
        const ref = { current: { highlightSuggestions } };
        renderHook(() => usePendingSuggestionMarks(ref, [sug('s1', 'open', '2026-12-03'), sug('s2', 'accepted', 'x')], false));
        expect(highlightSuggestions).toHaveBeenCalledWith([{ id: 's1', anchor: { quote: '2026-12-03' } }], null);
    });

    it('leaves the painting to the panel while it is open, and marks again when it closes', () => {
        const highlightSuggestions = vi.fn();
        const ref = { current: { highlightSuggestions } };
        const list = [sug('s1', 'open', 'Alpha')];
        const { rerender } = renderHook(({ open }) => usePendingSuggestionMarks(ref, list, open), { initialProps: { open: true } });
        expect(highlightSuggestions).not.toHaveBeenCalled();
        rerender({ open: false });
        expect(highlightSuggestions).toHaveBeenCalledWith([{ id: 's1', anchor: { quote: 'Alpha' } }], null);
    });

    it('clears the marks when the last suggestion is resolved', () => {
        const highlightSuggestions = vi.fn();
        const ref = { current: { highlightSuggestions } };
        const { rerender } = renderHook(({ list }) => usePendingSuggestionMarks(ref, list, false), { initialProps: { list: [sug('s1', 'open', 'Alpha')] } });
        rerender({ list: [sug('s1', 'accepted', 'Alpha')] });
        expect(highlightSuggestions).toHaveBeenLastCalledWith([], null);
    });
});
