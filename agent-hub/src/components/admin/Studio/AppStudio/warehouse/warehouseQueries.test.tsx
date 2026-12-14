import { useQueryClient } from '@tanstack/react-query';
import { waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHookWithClient } from '@/test/render';
import { useFinishedRuns, useWarehouse, useWarehouseChange, useWarehouseRuns } from './warehouseQueries';
import { fakeApi, RUN, VIEW } from './warehouse.testkit';

/**
 * The run log of a source follows its own runs: while one waits or loads it is read again every few
 * seconds, so "Waiting" turns into "Done" without a page reload; once every run has ended it stops.
 */
describe('warehouse queries', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('reads the runs again while one waits, and stops once it is done', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const api = fakeApi(VIEW());
        api.runs.mockResolvedValueOnce([RUN({ status: 'queued' })]).mockResolvedValue([RUN({ status: 'done' })]);
        const { result } = renderHookWithClient(() => useWarehouseRuns(api, 'app-1', 'conn_orders'));
        await waitFor(() => expect(result.current.data?.[0]?.status).toBe('queued'));
        await vi.advanceTimersByTimeAsync(5_100);
        await waitFor(() => expect(result.current.data?.[0]?.status).toBe('done'));
        const reads = api.runs.mock.calls.length;
        await vi.advanceTimersByTimeAsync(15_000);
        expect(api.runs.mock.calls.length).toBe(reads);
    });

    it('invalidates the graph, previews and app data when the observed job ends without polling itself', async () => {
        const { result, rerender } = renderHookWithClient((status: string) => {
            useFinishedRuns('one', [{ id: 'm', lastRun: RUN({ status }) }], 'refresh');
            return useQueryClient();
        }, { initialProps: 'queued' });
        const keys = [
            ['studio-warehouse-models', 'one'], ['studio-warehouse-models', 'one', 'preview', 'm'],
            ['studio-warehouse-models', 'one', 'graph'], ['studio-app-data', 'one'], ['studio-app-data', 'two'],
        ];
        for (const key of keys) result.current.setQueryData(key, {});
        const invalid = () => keys.map((k) => result.current.getQueryState(k)?.isInvalidated);
        rerender('running');
        expect(invalid()).toEqual([false, false, false, false, false]);
        rerender('done');
        expect(invalid()).toEqual([false, true, true, true, false]);
    });

    it('a change refused because the source was removed in another window reads the list again', async () => {
        const api = fakeApi(VIEW());
        const gone = Object.assign(new Error('This app has no source with that id.'), { body: { code: 'source_not_found' } });
        const { result } = renderHookWithClient(() => ({ list: useWarehouse(api, 'app-1'), run: useWarehouseChange('app-1', async () => { throw gone; }) }));
        await waitFor(() => expect(result.current.list.data).toBeTruthy());
        expect(api.overview).toHaveBeenCalledTimes(1);
        result.current.run.mutate(undefined);
        await waitFor(() => expect(api.overview).toHaveBeenCalledTimes(2));
    });
});
