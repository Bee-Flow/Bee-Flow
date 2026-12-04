import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import { useAddFiles } from './useAddFiles';

/** Each time files went in, the list is told (it then puts them in their place even with the pointer over it). */
describe('useAddFiles', () => {
    afterEach(() => { vi.unstubAllGlobals(); });

    it('counts the times files went in, not the times nothing did', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ document: { id: 'k', name: 'Plan.pdf', docType: 'file' } }), { status: 201, headers: { 'Content-Type': 'application/json' } })));
        const { result } = renderHook(() => useAddFiles(), { wrapper: queryWrapper() });
        expect(result.current.done).toBe(0);
        await act(async () => { await result.current.add([new File(['%PDF'], 'Plan.pdf')]); });
        expect(result.current.done).toBe(1);
        await act(async () => { await result.current.add([]); });
        expect(result.current.done).toBe(1);
    });
});
