import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetBatchClient } from '@/api/dataBatchClient';
import { runtimeValue } from '@/test/appRuntime';
import { DataProvider } from '../DataContext';
import { RuntimeProvider } from '../RuntimeContext';
import type { DataBinding } from '../resolveBinding.types';
import AppDataGrid from './AppDataGrid';
import type { NodeProps } from './appNode.types';

/**
 * A server search that fails (a time-out on a large table) must not leave the
 * viewer stuck: the grid offers to clear the search, and clearing it brings
 * the unsearched rows back.
 */

const ROWS = [
    { id: 'r1', title: 'Cable red' },
    { id: 'r2', title: 'Cable blue' },
    { id: 'r3', title: 'Switch white' },
];

type Read = { id: string; cursor?: string; limit?: number; search?: { value: string; fields: string[] }; total?: boolean };

function answer(read: Read) {
    if (read.search) return { id: read.id, ok: false, status: 504, error: 'statement timeout', code: 'query_timeout' };
    const start = read.cursor ? Number(read.cursor) : 0;
    const page = ROWS.slice(start, start + (read.limit ?? 50));
    const next = start + page.length < ROWS.length ? String(start + page.length) : null;
    return { id: read.id, ok: true, data: { records: page, nextCursor: next, ...(read.total ? { total: ROWS.length } : {}) } };
}

beforeEach(() => {
    __resetBatchClient();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        const body = JSON.parse(String((init as RequestInit).body)) as { reads: Read[] };
        return new Response(JSON.stringify({ results: body.reads.map(answer) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
});
afterEach(() => { vi.restoreAllMocks(); });

const node = {
    id: 'cmp_g', type: 'data_grid',
    props: {
        source: { kind: 'records', tableId: 'tbl_items1', limit: 2 } as DataBinding,
        pagination: 'loadMore', searchable: true,
        columns: [{ key: 'title', label: 'Title' }],
    },
} as NodeProps['node'];

describe('data_grid server search that fails', () => {
    it('offers to clear the search, which brings the rows back', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={client}>
                <DataProvider appId="app_1">
                    <RuntimeProvider value={runtimeValue({ mode: 'run' })}><AppDataGrid node={node} /></RuntimeProvider>
                </DataProvider>
            </QueryClientProvider>,
        );
        expect(await screen.findByText('Cable blue')).toBeTruthy();
        await userEvent.type(screen.getByRole('textbox', { name: 'Search rows' }), 'switch');
        expect(await screen.findByRole('alert')).toBeTruthy();
        await userEvent.click(await screen.findByRole('button', { name: 'Clear search' }));
        expect(await screen.findByText('Cable blue')).toBeTruthy();
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
        expect((screen.getByRole('textbox', { name: 'Search rows' }) as HTMLInputElement).value).toBe('');
    });
});
