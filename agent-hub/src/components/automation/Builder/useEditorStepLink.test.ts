import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import useEditorStepLink from './useEditorStepLink';

it('opens an existing entry once after the graph loads and clears the URL without adding to browser history', () => {
    const open = vi.fn(), report = vi.fn();
    const get = (key: string) => key === 'other' ? { id: key } : null;
    const { rerender } = renderHook(({ ready, id }: { ready: boolean; id: string | null }) => {
        useEditorStepLink(id, ready, get, open, report);
    }, { initialProps: { ready: false, id: 'other' as string | null } });
    expect(open).not.toHaveBeenCalled();
    rerender({ ready: true, id: 'missing' });
    expect(open).not.toHaveBeenCalled();
    rerender({ ready: true, id: 'other' });
    rerender({ ready: true, id: 'other' });
    expect(open).toHaveBeenCalledExactlyOnceWith('other');
    expect(report).toHaveBeenCalledExactlyOnceWith({ stepId: null }, { replace: true });
    rerender({ ready: true, id: null });
    rerender({ ready: true, id: 'other' });
    expect(open).toHaveBeenCalledTimes(2);
});
