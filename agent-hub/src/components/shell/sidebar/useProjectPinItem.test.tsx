import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const { calls, pins } = vi.hoisted(() => ({ calls: [] as Array<{ url: string; method: string; body: unknown }>, pins: { ids: ['p1'] as string[], refuse: null as null | { status: number; code?: string; error: string } } }));
vi.mock('@/utils/helpers', () => ({
    API_BASE: '',
    authFetch: async (url: string, init: RequestInit = {}) => {
        const method = init.method || 'GET';
        const sent = init.body ? JSON.parse(String(init.body)) : null;
        calls.push({ url: String(url), method, body: sent });
        if (pins.refuse) return { ok: false, status: pins.refuse.status, headers: { get: () => 'application/json' }, json: async () => pins.refuse, text: async () => JSON.stringify(pins.refuse) };
        if (method === 'PUT' && sent?.pinned) pins.ids = [...pins.ids, String(url).split('/')[3]];
        const body = method === 'GET' ? { projectIds: pins.ids } : { ok: true };
        return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
    },
}));

import { toast } from '@/components/shared/Toast';
import { queryWrapper } from '@/test/queryWrapper';
import { useProjectPinItem } from './useProjectPinItem';

/**
 * "Pin to sidebar" as a Menu row (LOSS-AUDIT 2.5): it reads the person's own
 * pins and pins or unpins the project on the server.
 */
describe('useProjectPinItem', () => {
    it('says Unpin for a pinned project and Pin for another, and saves the choice', async () => {
        const wrapper = queryWrapper();
        const pinned = renderHook(() => useProjectPinItem('p1'), { wrapper });
        await waitFor(() => expect(pinned.result.current.pinned).toBe(true));
        expect(pinned.result.current.label).toBe('Unpin from sidebar');

        const other = renderHook(() => useProjectPinItem('p2'), { wrapper });
        await waitFor(() => expect(other.result.current.label).toBe('Pin to sidebar'));
        act(() => other.result.current.onSelect());
        await waitFor(() => expect(calls.some(c => c.method === 'PUT')).toBe(true));
        expect(calls.find(c => c.method === 'PUT')).toEqual({ url: '/api/projects/p2/sidebar-pin', method: 'PUT', body: { pinned: true } });
        await waitFor(() => expect(other.result.current.pinned).toBe(true));
    });

    it.each([
        [{ status: 409, code: 'pin_limit', error: 'Too many' }, 'Could not pin this project. You can pin at most 20; unpin one first.'],
        [{ status: 500, error: 'boom' }, 'Could not change what is pinned. Try again.'],
    ])('says why a pin failed: %o', async (refuse, text) => {
        const said = vi.spyOn(toast, 'error');
        const item = renderHook(() => useProjectPinItem('p9'), { wrapper: queryWrapper() });
        await waitFor(() => expect(item.result.current.label).toBe('Pin to sidebar'));
        pins.refuse = refuse;
        act(() => item.result.current.onSelect());
        await waitFor(() => expect(said).toHaveBeenCalledWith(text));
        pins.refuse = null;
        said.mockRestore();
    });
});
