/**
 * The navigation's meeting count is its own query: a note added or removed in
 * the library asks it again, so the rail and the page header agree.
 */
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { meetingNotesKey } from '@/api/queries/meetingLibrary';
import { studioCountsKeys } from '@/api/queries/studioCounts';
import useTranscriptions from './useTranscriptions';

function setup() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
    client.setQueryData(meetingNotesKey, [{ id: 'a', title: 'A' }]);
    const spy = vi.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    return { ...renderHook(() => useTranscriptions(), { wrapper }), spy };
}

const recounts = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter((call) => JSON.stringify((call[0] as { queryKey?: unknown } | undefined)?.queryKey) === JSON.stringify(studioCountsKeys.all)).length;

describe('useTranscriptions keeps the navigation count in step', () => {
    it('asks the count again when a note is added or removed, not on a rename', () => {
        const { result, spy } = setup();
        act(() => result.current.upsertLocal({ id: 'b', title: 'B' }));
        expect(recounts(spy)).toBe(1);
        act(() => result.current.patchLocal('b', { title: 'B2' }));
        expect(recounts(spy)).toBe(1);
        act(() => result.current.removeLocal('a'));
        expect(recounts(spy)).toBe(2);
    });
});
