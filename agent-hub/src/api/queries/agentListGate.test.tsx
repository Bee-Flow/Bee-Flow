// The agent list is the builder's (GET /agents/all answers only those who may build agents): a member never asks for it,
// on the Cowork screens or in the settings, so no refused call shows up in the console.
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '@/authedApp/SessionContext';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { useCoworkAgents } from './coworkReads';
import { useSettingsAgentsQuery } from './shellReads';

afterEach(() => { vi.unstubAllGlobals(); });

function as(permissions: string[]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
            <SessionProvider user={{ id: 'u1', permissions } as never}>{children}</SessionProvider>
        </QueryClientProvider>
    );
}

describe('the agent list for a member', () => {
    it('is not asked for in Cowork', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ error: 'Forbidden' }, 403));
        const { result } = renderHook(() => useCoworkAgents(), { wrapper: as(['use_chat']) });
        await new Promise((r) => setTimeout(r, 50));
        expect(result.current).toEqual([]);
        expect(calls.filter((c) => c.url.includes('/agents/all'))).toEqual([]);
    });

    it('is not asked for in the settings', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ error: 'Forbidden' }, 403));
        renderHook(() => useSettingsAgentsQuery(), { wrapper: as(['use_chat']) });
        await new Promise((r) => setTimeout(r, 50));
        expect(calls.filter((c) => c.url.includes('/agents/all'))).toEqual([]);
    });

    it('is read for someone who builds agents', async () => {
        const calls = stubRecordingFetch(() => jsonResponse([{ id: 'a1', name: 'Writer' }]));
        const { result } = renderHook(() => useCoworkAgents(), { wrapper: as(['create_agents']) });
        await waitFor(() => expect(result.current).toHaveLength(1));
        expect(calls.some((c) => c.url.includes('/agents/all'))).toBe(true);
    });
});
