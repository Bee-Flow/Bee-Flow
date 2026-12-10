import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetBatchClient } from '@/api/dataBatchClient';
import { runtimeValue } from '@/test/appRuntime';
import { DataProvider } from '../DataContext';
import { RuntimeProvider } from '../RuntimeContext';
import type { DataBinding } from '../resolveBinding.types';
import AppDataGrid from './AppDataGrid';
import type { NodeProps } from './appNode.types';
import { gridSearchFields, hasMoreRows, withGridSearch } from './grid/gridServerSearch';

/**
 * The data_grid search box over a paged records source: with more rows on the
 * server than loaded, the text goes to the server as the binding's search;
 * with every row loaded it filters in the browser, as it always did.
 */

const ROWS = [
    { id: 'r1', title: 'Cable red', price: 3 },
    { id: 'r2', title: 'Cable blue', price: 4 },
    { id: 'r3', title: 'Switch white', price: 9 },
];

type Read = { id: string; cursor?: string; limit?: number; search?: { value: string; fields: string[] }; total?: boolean };
let reads: Read[] = [];

function answer(read: Read) {
    const value = read.search?.value.toLowerCase();
    const matching = value ? ROWS.filter((r) => r.title.toLowerCase().includes(value)) : ROWS;
    const start = read.cursor ? Number(read.cursor) : 0;
    const page = matching.slice(start, start + (read.limit ?? 50));
    const next = start + page.length < matching.length ? String(start + page.length) : null;
    return { id: read.id, ok: true, data: { records: page, nextCursor: next, ...(read.total ? { total: matching.length } : {}) } };
}

beforeEach(() => {
    __resetBatchClient();
    reads = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        const body = JSON.parse(String((init as RequestInit).body)) as { reads: Read[] };
        reads.push(...body.reads);
        return new Response(JSON.stringify({ results: body.reads.map(answer) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
});
afterEach(() => { vi.restoreAllMocks(); });

function mount(ui: ReactElement) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <DataProvider appId="app_1">
                <RuntimeProvider value={runtimeValue({ mode: 'run' })}>{ui}</RuntimeProvider>
            </DataProvider>
        </QueryClientProvider>,
    );
}

const gridNode = (limit: number) => ({
    id: 'cmp_g', type: 'data_grid',
    props: {
        source: { kind: 'records', tableId: 'tbl_items1', limit } as DataBinding,
        pagination: 'loadMore', searchable: true,
        columns: [{ key: 'title', label: 'Title' }, { key: 'price', label: 'Price' }],
    },
}) as NodeProps['node'];

describe('data_grid search over a paged records source', () => {
    it('with more rows on the server, the search box asks the server', async () => {
        mount(<AppDataGrid node={gridNode(2)} />);
        expect(await screen.findByText('Cable blue')).toBeTruthy();
        expect(screen.queryByText('Switch white')).toBeNull();
        await userEvent.type(screen.getByRole('textbox', { name: 'Search rows' }), 'switch');
        expect(await screen.findByText('Switch white')).toBeTruthy();
        await waitFor(() => expect(screen.queryByText('Cable red')).toBeNull());
        const searched = reads.filter((r) => r.search);
        expect(searched.length).toBeGreaterThan(0);
        expect(searched[searched.length - 1].search).toEqual({ value: 'switch', fields: ['title'] });
        // Cleared: back to the first page of the plain source.
        await userEvent.clear(screen.getByRole('textbox', { name: 'Search rows' }));
        expect(await screen.findByText('Cable red')).toBeTruthy();
    });

    it('with every row loaded, the search box filters in the browser and reads nothing more', async () => {
        mount(<AppDataGrid node={gridNode(50)} />);
        expect(await screen.findByText('Switch white')).toBeTruthy();
        const before = reads.length;
        await userEvent.type(screen.getByRole('textbox', { name: 'Search rows' }), 'blue');
        await waitFor(() => expect(screen.queryByText('Cable red')).toBeNull());
        expect(screen.getByText('Cable blue')).toBeTruthy();
        await new Promise((r) => setTimeout(r, 400));
        expect(reads.length).toBe(before);
    });
});

describe('gridServerSearch: the pure part', () => {
    const SOURCE = { kind: 'records', tableId: 'tbl_items1' } as DataBinding;

    it('searches the shown text columns only', () => {
        const columns = [{ key: 'title' }, { key: 'price' }, { key: 'note', hidden: true }, { key: 'supplier.name' }, { key: 'tags' }, { key: 'empty' }];
        const rows = [{ title: 'a', price: 1, note: 'x', 'supplier.name': 'y', tags: ['t'], empty: null }, { title: null }];
        expect(gridSearchFields(columns, rows)).toEqual(['title']);
    });

    it('knows when the server holds more rows', () => {
        const paging = { mode: 'loadMore', pages: 1, from: 0, shown: 2, total: 2, canNext: false, canPrev: false, loading: false, failed: false, next: () => {}, prev: () => {} } as const;
        expect(hasMoreRows(null)).toBe(false);
        expect(hasMoreRows(paging)).toBe(false);
        expect(hasMoreRows({ ...paging, canNext: true })).toBe(true);
        expect(hasMoreRows({ ...paging, total: 5 })).toBe(true);
    });

    it('adds the search to a records source, never over a search the author set', () => {
        expect(withGridSearch(SOURCE, ' cable ', ['title'])).toEqual({ ...SOURCE, search: { value: 'cable', fields: ['title'] } });
        expect(withGridSearch(SOURCE, '  ', ['title'])).toBe(SOURCE);
        expect(withGridSearch(SOURCE, 'x', [])).toBe(SOURCE);
        const own = { ...SOURCE, search: { value: 'a', fields: ['title'] } } as DataBinding;
        expect(withGridSearch(own, 'x', ['title'])).toBe(own);
        const literal = { kind: 'static', value: [] };
        expect(withGridSearch(literal as never, 'x', ['title'])).toBe(literal);
    });
});
