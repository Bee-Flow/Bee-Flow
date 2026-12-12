import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { SpeedApi, SpeedDecision, SpeedView } from '@/api/studioWarehouseSpeed';
import SpeedPanel from './SpeedPanel';

/**
 * The Speed panel of a model table: every index with its columns in words, its size or that the next
 * refresh builds it, and why it exists, the measure that asked for it named.
 */

const VIEW: SpeedView = {
    tableId: 'tbl_mod001', name: 'Sales lines', rows: 6214300,
    indexes: [
        { name: 'pk_tbl_mod001', columns: [{ key: 'id', name: null }], unique: true, reason: 'row_id', measures: [], built: true, bytes: 8192 },
        { name: 'uq_tbl_mod001_k0', columns: [{ key: 'order_no', name: 'Order no.' }, { key: 'line', name: 'Line' }], unique: true, reason: 'key', measures: [], built: true, bytes: 3_250_000 },
        { name: 'ixd_a', columns: [{ key: 'order_date', name: 'Order date' }], unique: false, reason: 'measure_date', measures: ['Revenue'], built: false, bytes: null },
        { name: 'ixd_b', columns: [{ key: 'customer', name: 'Customer' }, { key: 'order_date', name: 'Order date' }], unique: false, reason: 'person', measures: [], built: true, bytes: 310 * 1024 * 1024 },
        { name: 'ix_tbl_mod001_recent', columns: [{ key: 'created_at', name: null }, { key: 'id', name: null }], unique: false, reason: 'list', measures: [], built: true, bytes: 4096 },
    ],
};

describe('SpeedPanel', () => {
    it('lists every index with its columns, its size and its reason in words', async () => {
        const api: SpeedApi = { speed: vi.fn(async () => VIEW) };
        renderWithClient(<SpeedPanel appId="app-1" tableId="tbl_mod001" api={api} />);
        expect(await screen.findByTestId('speed-panel')).toBeInTheDocument();
        expect(api.speed).toHaveBeenCalledWith('app-1', 'tbl_mod001');
        expect(screen.getByText(`${(6214300).toLocaleString()} rows`)).toBeInTheDocument();
        expect(screen.getByText('Order no., then Line')).toBeInTheDocument();
        expect(screen.getByText('Customer, then Order date')).toBeInTheDocument();
        expect(screen.getByText('index · 310 MB')).toBeInTheDocument();
        expect(screen.getByText('index · built at the next refresh')).toBeInTheDocument();
        expect(screen.getByText('The date field of Revenue: a question about a period reads only that period.')).toBeInTheDocument();
        expect(screen.getByText('Added by a person who builds this app.')).toBeInTheDocument();
        expect(screen.getByText('Created, then Row id')).toBeInTheDocument();
        expect(document.querySelectorAll('[data-index-reason]')).toHaveLength(5);
        expect(screen.queryByTestId('speed-storage')).toBeNull();
    });

    it.each([
        [{ parts: 36 }, 'Stored per month, 36 parts: a question about a period reads only the months it covers.'],
        [{ months: 1500, maxParts: 1200 }, 'Stored whole: its rows fall in 1,500 months, more than the 1,200 parts a table stored per month may have.'],
    ])('says how a table is stored (%o)', async (storage, text) => {
        const api: SpeedApi = { speed: vi.fn(async () => ({ ...VIEW, storage })) };
        renderWithClient(<SpeedPanel appId="app-1" tableId="tbl_mod001" api={api} />);
        expect(await screen.findByTestId('speed-storage')).toHaveTextContent(text);
    });

    it('says so when the indexes cannot be read', async () => {
        const api: SpeedApi = { speed: vi.fn(async () => { throw new Error('refused'); }) };
        renderWithClient(<SpeedPanel appId="app-1" tableId="tbl_mod001" api={api} />);
        expect(await screen.findByRole('alert')).toHaveTextContent('The indexes could not be read.');
    });

    it('shows the slow questions, the proposals and what was left alone with the reason, never a value', async () => {
        const api: SpeedApi = { speed: vi.fn(async () => LEARNED_VIEW), change: vi.fn(async () => CHANGED) };
        renderWithClient(<SpeedPanel appId="app-1" tableId="tbl_mod001" api={api} />);
        expect(await screen.findByTestId('speed-panel')).toBeInTheDocument();
        expect(screen.getByText('12 questions, 7 over the target of 1.0 s.')).toBeInTheDocument();
        expect(screen.getByText('Slow questions found')).toBeInTheDocument();
        const slow = document.querySelector('[data-slow-shape="sh_learned"]') as HTMLElement;
        expect(within(slow).getByText('A measure filtered on Customer, Order date (a range)')).toBeInTheDocument();
        expect(within(slow).getByText('Index made: Customer, then Order date.')).toBeInTheDocument();
        expect(screen.getByText('learned index · 64 kB')).toBeInTheDocument();
        expect(screen.getByText('Made for “A measure filtered on Customer, Order date (a range)”, asked 5 times, typically 3.2 s.')).toBeInTheDocument();
        const left = Array.from(document.querySelectorAll('[data-left-reason]')).map((el) => el.getAttribute('data-left-reason'));
        expect(left).toEqual(['small_table', 'few_values']);
        expect(screen.getByText('Left alone: 900 rows, reading the whole table is faster.')).toBeInTheDocument();
        expect(screen.getByText('Left alone: Status has only 3 different values.')).toBeInTheDocument();
        expect(screen.getByText('Proposed: Product, then Order date. The table is large, so the index adds to every refresh.')).toBeInTheDocument();
    });

    it('applies or dismisses a proposal, and pins or removes an index in the expert fold', async () => {
        const user = userEvent.setup();
        const change = vi.fn(async () => CHANGED);
        const api: SpeedApi = { speed: vi.fn(async () => LEARNED_VIEW), change };
        renderWithClient(<SpeedPanel appId="app-1" tableId="tbl_mod001" api={api} />);
        const proposal = (await screen.findByTestId('speed-panel')).querySelector('[data-proposal="sh_prop"]') as HTMLElement;
        await user.click(within(proposal).getByRole('button', { name: 'Apply' }));
        expect(change).toHaveBeenLastCalledWith('app-1', 'tbl_mod001', { action: 'pin', shape: 'sh_prop' });
        await user.click(within(proposal).getByRole('button', { name: 'Dismiss' }));
        expect(change).toHaveBeenLastCalledWith('app-1', 'tbl_mod001', { action: 'dismiss', shape: 'sh_prop' });
        const expert = screen.getByTestId('speed-expert');
        await user.click(within(expert).getByText('Expert: pin or remove an index'));
        await user.click(within(expert).getByRole('button', { name: 'Pin' }));
        expect(change).toHaveBeenLastCalledWith('app-1', 'tbl_mod001', { action: 'pin', index: 'ixl_tbl_mod001_abc' });
        const removes = within(expert).getAllByRole('button', { name: 'Remove' });
        expect(removes).toHaveLength(2);
        await user.click(removes[0]);
        expect(change).toHaveBeenLastCalledWith('app-1', 'tbl_mod001', { action: 'remove', index: 'ixd_b' });
    });

    it('shows a costed summary proposal with estimates, the summaries and which one answered a question', async () => {
        const user = userEvent.setup();
        const change = vi.fn(async () => CHANGED);
        const api: SpeedApi = { speed: vi.fn(async () => SUMMARY_VIEW), change };
        renderWithClient(<SpeedPanel appId="app-1" tableId="tbl_mod001" api={api} />);
        const proposal = (await screen.findByTestId('speed-panel')).querySelector('[data-proposal="sh_sum"]') as HTMLElement;
        expect(within(proposal).getByText('Proposed: a summary by month and Region. Measures on this table read it in place of the table whenever it gives the same answer.')).toBeInTheDocument();
        expect(within(proposal).getByText('About 720 rows (estimate). Adds about 3.0 s to each refresh (estimate). Questions like this from 3.2 s to about 0.05 s (estimate).')).toBeInTheDocument();
        await user.click(within(proposal).getByRole('button', { name: 'Apply' }));
        expect(change).toHaveBeenLastCalledWith('app-1', 'tbl_mod001', { action: 'pin', shape: 'sh_sum' });

        expect(screen.getByText('Summary tables')).toBeInTheDocument();
        const summary = document.querySelector('[data-summary="tbl_sum001"]') as HTMLElement;
        expect(within(summary).getByText('Sales lines · month × Region')).toBeInTheDocument();
        expect(within(summary).getByText('a summary by month and Region · 720 rows · answered 41 questions')).toBeInTheDocument();
        const slow = document.querySelector('[data-slow-shape="sh_slow"]') as HTMLElement;
        expect(within(slow).getByText('Answered 41 times from the summary Sales lines · month × Region.')).toBeInTheDocument();
        expect(within(slow).getByText('2 times a summary was behind this table, so the table answered.')).toBeInTheDocument();
        expect(screen.getByText('Left alone: it splits by a link, and a summary keeps plain values only.')).toBeInTheDocument();
    });

    it('opened on a summary, names the table it summarises', async () => {
        const api: SpeedApi = { speed: vi.fn(async () => ({ ...VIEW, tableId: 'tbl_sum001', summaryOf: { tableId: 'tbl_mod001', name: 'Sales lines' } })) };
        renderWithClient(<SpeedPanel appId="app-1" tableId="tbl_sum001" api={api} />);
        expect(await screen.findByText('A summary of Sales lines: measures on Sales lines read it in place of that table whenever it gives the same answer and is up to date.')).toBeInTheDocument();
    });
});

const CHANGED = { tableId: 'tbl_mod001', action: 'pin', index: null };
const CUSTOMER = { key: 'customer', name: 'Customer' };
const ORDER_DATE = { key: 'order_date', name: 'Order date' };
const MEASURE_Q = { kind: 'measure', filters: [{ col: CUSTOMER, op: 'eq' }, { col: ORDER_DATE, op: 'range' }], group: [], sort: [], join: [] };
const decision = (over: Partial<SpeedDecision>): SpeedDecision => ({
    shape: 'sh', decision: 'left', reason: 'rare', detail: {}, index: null, decidedBy: 'product',
    p50Before: null, p50After: null, decidedAt: '2026-12-12T10:00:00Z', question: MEASURE_Q, asked: 5, ...over,
});
const LEARNED = decision({ shape: 'sh_learned', decision: 'learned', reason: 'slow_frequent', index: { columns: [CUSTOMER, ORDER_DATE], where: null }, p50Before: 3200 });
const LEARNED_VIEW: SpeedView = {
    ...VIEW,
    indexes: [
        ...VIEW.indexes.slice(0, -1),
        { name: 'ixl_tbl_mod001_abc', columns: [CUSTOMER, ORDER_DATE], unique: false, reason: 'learned', measures: [], built: true, bytes: 64 * 1024, learned: LEARNED },
        ...VIEW.indexes.slice(-1),
    ],
    budget: { targetMs: 1000, stopMs: 15000 },
    questions: { asked: 12, cached: 3, slow: 7 },
    slow: [{ shape: 'sh_learned', question: MEASURE_Q, asked: 5, slow: 5, stopped: 0, cached: 0, p50Ms: 3200, p95Ms: 4100, lastSeen: null, decision: LEARNED }],
    proposals: [decision({ shape: 'sh_prop', decision: 'proposed', reason: 'large_table', index: { columns: [{ key: 'product', name: 'Product' }, ORDER_DATE], where: null } })],
    leftAlone: [
        decision({ shape: 'sh_small', reason: 'small_table', detail: { rows: 900 } }),
        decision({ shape: 'sh_few', reason: 'few_values', detail: { column: 'status', distinct: 3 }, index: { columns: [{ key: 'status', name: 'Status' }], where: null } }),
    ],
};

const REGION = { key: 'region', name: 'Region' };
const SUMMARY_VIEW: SpeedView = {
    ...VIEW,
    budget: { targetMs: 1000, stopMs: 15000 },
    questions: { asked: 60, cached: 0, slow: 19 },
    slow: [{ shape: 'sh_slow', question: { ...MEASURE_Q, group: [REGION] }, asked: 60, slow: 19, stopped: 0, cached: 0, p50Ms: 3200, p95Ms: 4100, lastSeen: null, decision: null, fromSummary: 41, answeredBy: 'Sales lines · month × Region', behind: 2 }],
    proposals: [decision({
        shape: 'sh_sum', decision: 'proposed', reason: 'summary', summary: { by: [REGION], date: { col: ORDER_DATE, level: 'month' } },
        detail: { asked: 60, slow: 19, p50Ms: 3200, rows: 6214300, estRows: 720, estMs: 50, refreshSeconds: 3, summary: { by: ['region'], date: { field: 'order_date', level: 'month' } } },
    })],
    leftAlone: [decision({ shape: 'sh_link', reason: 'summary_link' })],
    summaries: [{ tableId: 'tbl_sum001', name: 'Sales lines · month × Region', rows: 720, level: 'month', by: [REGION], answered: 41 }],
};

describe('SpeedPanel dismissed', () => {
    it('lists a dismissed proposal once, under its own heading', async () => {
        const dismissed = { shape: 'sh_no', decision: 'dismissed', reason: 'large_table', index: { columns: [{ key: 'status', name: 'Status' }], where: null }, question: null, asked: 3, p50Before: null, p50After: null, detail: {} } as unknown as SpeedDecision;
        const api: SpeedApi = { speed: vi.fn(async () => ({ ...VIEW, leftAlone: [], dismissed: [dismissed] })) };
        renderWithClient(<SpeedPanel appId="app-1" tableId="tbl_mod001" api={api} />);
        expect(await screen.findByText('Dismissed')).toBeInTheDocument();
        expect(screen.queryByText('Left alone on purpose')).toBeNull();
        expect(document.querySelectorAll('[data-dismissed="sh_no"]')).toHaveLength(1);
    });
});
