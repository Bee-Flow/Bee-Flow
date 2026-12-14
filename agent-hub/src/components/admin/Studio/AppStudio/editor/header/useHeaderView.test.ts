import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { AppPlaceContext } from '../appPlace';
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

    it('opens on the Data subtab the address names, and tells the address every view it moves to', () => {
        const reportView = vi.fn();
        const wrapper = ({ children }: { children: ReactNode }) => createElement(AppPlaceContext.Provider, { value: { initialDataTab: 'models', reportView, reportDataTab: vi.fn() } }, children);
        const { result } = renderHook(() => useHeaderView('edit', vi.fn(), null, 'data'), { wrapper });
        expect(result.current.dataOpen.tab).toBe('models');
        expect(reportView).toHaveBeenLastCalledWith('data');
        act(() => result.current.applyView('logic'));
        expect(reportView).toHaveBeenLastCalledWith('logic');
    });
});
