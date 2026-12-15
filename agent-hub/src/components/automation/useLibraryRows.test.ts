import { act, cleanup, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper, testQueryClient } from '@/test/queryWrapper';
import { studioCountsKeys } from '@/api/queries/studioCounts';
import { useLibraryCount, useLibraryRows } from './useLibraryRows';

const steps = (...ids: string[]) => ({ steps: ids.map(id => ({ id })) });
const settle = () => act(async () => { await Promise.resolve(); });

describe('independent automation library requests', () => {
    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
    });

    it('keeps the Studio count current for owned rows without exposing hidden counts or including shared rows', () => {
        const client = testQueryClient();
        const key = studioCountsKeys.all;
        client.setQueryData(key, { counts: { automations: 4, runs: 18 }, makers: 3 });
        const rows = [{ id: 'a', myRole: 'owner' }, { id: 'b', myRole: 'edit' }];
        const { rerender } = renderHook((ready: boolean) => useLibraryCount(rows, ready), {
            initialProps: false, wrapper: queryWrapper(client),
        });
        expect(client.getQueryData(key)).toMatchObject({ counts: { automations: 4 } });
        rerender(true);
        expect(client.getQueryData(key)).toEqual({ counts: { automations: 1, runs: 18 }, makers: 3 });
        client.setQueryData(key, { counts: { runs: 18 } });
        rerender(false);
        rerender(true);
        expect(client.getQueryData(key)).toEqual({ counts: { runs: 18 } });
    });

    it('sends one initial read in Strict Mode and refreshes on return from editing', async () => {
        const read = vi.fn().mockResolvedValue(steps('a'));
        const { result, rerender } = renderHook(
            (editing: boolean) => useLibraryRows('steps', read, editing),
            { initialProps: false, wrapper: StrictMode },
        );
        await settle();
        expect(read).toHaveBeenCalledTimes(1);
        expect(result.current.rows).toEqual(steps('a').steps);
        rerender(true);
        await settle();
        expect(read).toHaveBeenCalledTimes(1);
        rerender(false);
        await settle();
        expect(read).toHaveBeenCalledTimes(2);
    });

    it.each([401, 403, 404])('drops private rows on access loss (%s)', async status => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const read = vi.fn().mockResolvedValueOnce(steps('private')).mockRejectedValueOnce({ status });
        const { result } = renderHook(() => useLibraryRows('steps', read));
        await settle();
        expect(result.current.rows).toHaveLength(1);
        await act(() => result.current.refresh());
        expect(result.current.rows).toEqual([]);
        expect(result.current.failed).toBe(true);
    });

    it('keeps the previous data on an invalid reply and recovers on retry', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const read = vi.fn()
            .mockResolvedValueOnce(steps('a'))
            .mockResolvedValueOnce({ steps: [null] })
            .mockResolvedValueOnce(steps());
        const { result } = renderHook(() => useLibraryRows('steps', read, true));
        await settle();
        expect(result.current.loading).toBe(false);
        await act(() => result.current.refresh());
        expect(result.current.failed).toBe(true);
        expect(result.current.rows).toEqual(steps('a').steps);
        await act(() => result.current.refresh());
        expect(result.current.failed).toBe(false);
        expect(result.current.rows).toEqual([]);
    });

    it('ignores a late failure of an older request after a successful refresh', async () => {
        let reject!: (error: Error) => void;
        const read = vi.fn()
            .mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }))
            .mockResolvedValueOnce(steps('new'));
        const { result } = renderHook(() => useLibraryRows('steps', read));
        await settle();
        expect(result.current.loading).toBe(true);
        await act(() => result.current.refresh());
        await act(async () => { reject(new Error('offline')); });
        expect(result.current.rows).toEqual(steps('new').steps);
        expect(result.current.failed).toBe(false);
        expect(result.current.loading).toBe(false);
    });
});
