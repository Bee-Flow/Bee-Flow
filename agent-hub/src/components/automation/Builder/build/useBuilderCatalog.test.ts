import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useBuilderCatalog } from './useBuilderCatalog';

describe('Refreshing the builder catalog', () => {
    it('drops old grants after a failed read and can retry without a page reload', async () => {
        const load = vi.fn().mockResolvedValueOnce({ apps: [{ id: 'gmail' }] })
            .mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ apps: [] });
        const { result, rerender } = renderHook((nonce: number) => useBuilderCatalog(load, nonce), { initialProps: 0 });
        await waitFor(() => expect(result.current.catalog).toEqual({ apps: [{ id: 'gmail' }] }));
        rerender(1);
        await waitFor(() => expect(result.current.catalogError).toBe(true));
        expect(result.current.catalog).toBeNull();
        act(() => result.current.retryCatalog());
        await waitFor(() => expect(result.current.catalog).toEqual({ apps: [] }));
        expect(result.current.catalogError).toBe(false);
    });

    it('aborts a superseded response even if the fetch implementation ignores its signal', async () => {
        let finish: (value: unknown) => void = () => {};
        const slow = new Promise(resolve => { finish = resolve; });
        const load = vi.fn().mockReturnValueOnce(slow).mockResolvedValue({ apps: [] });
        const { result, rerender, unmount } = renderHook((nonce: number) => useBuilderCatalog(load, nonce), { initialProps: 0 });
        rerender(1);
        await waitFor(() => expect(result.current.catalog).toEqual({ apps: [] }));
        await act(async () => { finish({ apps: [{ id: 'gone' }] }); });
        expect(load.mock.calls[0][0].aborted).toBe(true);
        expect(result.current.catalog).toEqual({ apps: [] });
        unmount();
        expect(load.mock.calls[1][0].aborted).toBe(true);
    });

    it('shows a failure when a successful response is missing the list', async () => {
        const load = vi.fn(async () => ({}));
        const { result } = renderHook(() => useBuilderCatalog(load, 0));
        await waitFor(() => expect(result.current.catalogError).toBe(true));
    });
});
