import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, it, expect, vi } from 'vitest';
import type { ComponentProps, ReactElement } from 'react';
import { stub } from '@/test/mocks';
import AppPivot from './AppPivot';
import { DataProvider } from '../DataContext';
import { RuntimeProvider, buildScope, DEFAULT_RUNTIME } from '../RuntimeContext';
import { stableStringify } from '../resolveBinding.helpers';
import type { MatrixAnswer } from '../reportReads';

const ANSWER: MatrixAnswer = {
    kind: 'matrix',
    rowFields: [{ key: 'r0', name: 'Region' }, { key: 'r1', name: 'Status' }],
    columnFields: [{ key: 'c0', name: 'Closed', level: 'month' }],
    measures: [{ key: 'revenue', name: 'Revenue', format: { style: 'currency', currency: 'EUR' } }],
    columns: [{ key: '["2026-01"]', at: ['2026-01'] }, { key: '["2026-02"]', at: ['2026-02'] }],
    rows: [
        { key: '1', at: ['north', 'open'], cells: { '["2026-01"]': { revenue: 50 } }, total: { revenue: 50 } },
        { key: '2', at: ['north', 'paid'], cells: { '["2026-01"]': { revenue: 100 } }, total: { revenue: 100 } },
        { key: '3', at: ['south', 'paid'], cells: { '["2026-02"]': { revenue: 230 } }, total: { revenue: 230 } },
    ],
    subtotals: [
        { level: 1, at: ['north'], cells: { '["2026-01"]': { revenue: 150 } }, total: { revenue: 150 } },
        { level: 1, at: ['south'], cells: { '["2026-02"]': { revenue: 230 } }, total: { revenue: 230 } },
    ],
    columnTotals: { '["2026-01"]': { revenue: 150 }, '["2026-02"]': { revenue: 230 } },
    grand: { revenue: 380 },
    cellCount: 6,
};

const PROPS = { matrixMeasures: ['revenue'], matrixRows: [{ path: 'customer.region' }, { path: 'status' }], matrixColumns: [{ date: 'closed_on', level: 'month' }], showTotals: true, subtotals: true };
/** The read the matrix makes for these props: the key its answer is kept under. */
const READ = { kind: 'measureMatrix', measures: ['revenue'], rows: PROPS.matrixRows, columns: PROPS.matrixColumns, totals: true, subtotals: true };

function matrixNode(over = {}) {
    return stub<ComponentProps<typeof AppPivot>['node']>({ id: 'cmp_mtx', type: 'pivot', visible: true, props: { ...PROPS, ...over }, style: { span: 12 } });
}

function renderMatrix(ui: ReactElement, answer: MatrixAnswer | null = ANSWER) {
    const client = new QueryClient();
    if (answer) client.setQueryData(['studio-app-data', 'app-1', 'report', stableStringify(READ)], answer);
    const value = { ...DEFAULT_RUNTIME, scope: buildScope({ now: '2026-12-10T00:00:00.000Z' }) };
    return render(
        <QueryClientProvider client={client}>
            <DataProvider appId="app-1"><RuntimeProvider value={value}>{ui}</RuntimeProvider></DataProvider>
        </QueryClientProvider>,
    );
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('a pivot with matrix measures', () => {
    it('writes the answer of the server: fields down the side, periods across the top in words, totals and subtotals', async () => {
        renderMatrix(<AppPivot node={matrixNode()} />);
        expect(await screen.findByText('Region')).toBeTruthy();
        expect(screen.getByText('Status')).toBeTruthy();
        expect(screen.getAllByText('Total').length).toBeGreaterThan(1);
        // A period key is written as the person reads it, not as "2026-01".
        expect(document.body.textContent).not.toContain('2026-01');
        expect(document.body.textContent).toMatch(/jan/i);
        // The numbers of the measure in its own format; a subtotal after each group of the first field; the grand total last.
        const text = document.body.textContent ?? '';
        expect(text).toMatch(/€\s?380/);
        expect(screen.getAllByText(/Subtotal/).length).toBe(2);
        const rows = [...document.querySelectorAll('tbody tr')].map((r) => r.textContent ?? '');
        expect(rows).toHaveLength(6);
        expect(rows[2]).toMatch(/north.*Subtotal.*150/);
        expect(rows.at(-1)).toMatch(/^Total.*380/);
    });

    it('leaves the rows pivot alone when there are no matrix measures', () => {
        renderMatrix(<AppPivot node={stub<ComponentProps<typeof AppPivot>['node']>({ id: 'cmp_p', type: 'pivot', visible: true, props: { source: { kind: 'static', value: [{ a: 'x', n: 1 }] }, rows: [{ key: 'a' }], values: [{ key: 'n', agg: 'sum', label: 'N', format: 'number' }] }, style: { span: 12 } })} />, null);
        expect(document.querySelector('[data-app-matrix]')).toBeNull();
        expect(screen.getByText('x')).toBeTruthy();
    });

    it('offers the download only when its author made it exportable, and sends the read of this very matrix', async () => {
        const { unmount } = renderMatrix(<AppPivot node={matrixNode()} />);
        await screen.findByText('Region');
        expect(screen.queryByRole('button', { name: /Export/ })).toBeNull();
        unmount();

        const sent: Array<{ url: string; body: Record<string, unknown> }> = [];
        const clicked: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body?: string }) => {
            sent.push({ url: String(url), body: JSON.parse(init.body ?? '{}') as Record<string, unknown> });
            return new Response('"a";"b"', { status: 200, headers: { 'Content-Disposition': 'attachment; filename="Matrix.csv"', 'Content-Type': 'text/csv' } });
        }));
        vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
        const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function save(this: HTMLAnchorElement) { clicked.push(this.download); });
        renderMatrix(<AppPivot node={matrixNode({ exportable: true })} />);
        fireEvent.click(await screen.findByRole('button', { name: /Export/ }));
        expect(screen.getByText(/in your language/)).toBeTruthy();
        fireEvent.click(screen.getByRole('menuitem', { name: /CSV file/ }));
        await waitFor(() => expect(clicked).toEqual(['Matrix.csv']));
        expect(sent[0].url).toContain('/api/studio-apps/app-1/data/export-view');
        expect(sent[0].body).toMatchObject({ format: 'csv', nodeId: 'cmp_mtx', read: READ, labels: { total: 'Total', subtotal: 'Subtotal' } });
        click.mockRestore();
    });
});
