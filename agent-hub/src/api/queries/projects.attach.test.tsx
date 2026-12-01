import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { queryWrapper, testQueryClient } from '@/test/queryWrapper';
import { useAttachResource } from './projects';

/** Moving an item into or out of a project changes where every list says it lives, not only the project's own. */

afterEach(() => { vi.unstubAllGlobals(); });

it('refreshes the library, the meetings and the pickers after a move', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const client = testQueryClient();
    const keys = [['studio-documents', 'library', {}], ['meeting-library', 'notes'], ['project-content', 'mine', 'documents']];
    for (const key of keys) client.setQueryData(key, {});
    const { result } = renderHook(() => useAttachResource('p1'), { wrapper: queryWrapper(client) });
    await act(() => result.current.mutateAsync({ kind: 'document', id: 'd1', attach: true }));
    for (const key of keys) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
});
