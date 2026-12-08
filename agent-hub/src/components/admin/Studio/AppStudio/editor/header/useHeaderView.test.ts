import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useHeaderView } from './useHeaderView';

describe('useHeaderView', () => {
    it('opens on the canvas by default', () => {
        const { result } = renderHook(() => useHeaderView('edit', vi.fn(), null));
        expect(result.current.view).toBe('edit');
    });

    it('opens on the view a link asks for, and tells the shell', () => {
        const onViewChange = vi.fn();
        const { result } = renderHook(() => useHeaderView('edit', vi.fn(), onViewChange, 'data'));
        expect(result.current.view).toBe('data');
        expect(result.current.dataOpen.tab).toBe('tables');
        expect(onViewChange).toHaveBeenCalledWith('data');
    });
});
