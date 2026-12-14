import userEvent from '@testing-library/user-event';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi } from 'vitest';
import RowsBehindPanel, { cellText, humanize } from './RowsBehindPanel';
import { plainMeasureOf } from './useChartReport';
import { DataProvider } from '../DataContext';
import { stableStringify } from '../resolveBinding.helpers';
import type { RowsAnswer, RowsRead } from '../reportReads';

const answer: RowsAnswer = {
    columns: [
        { key: 'number', type: 'text', label: 'number' },
        { key: 'amount', type: 'number', label: 'Bedrag' },
        { key: 'ordered_on', type: 'date', label: 'ordered_on' },
        { key: 'paid', type: 'bool', label: 'Betaald' },
    ],
    rows: [{ number: 'O-1005', amount: 2100.5, ordered_on: '2026-03-05', paid: true }, { number: 'O-1006', amount: 640, ordered_on: '2026-03-21T00:00:00.000Z', paid: false }],
    total: 3, truncated: true,
};
const READ: RowsRead = { kind: 'measureRows', measure: 'revenue' };

const t = (_k: string, fallback: string) => fallback;

/** The panel over a query client that already holds the answer of its read (as the batch road leaves it). */
function renderPanel(onClose: () => void, read: RowsRead | null = READ) {
    const client = new QueryClient();
    const cacheKey = (offset = 0) => ['studio-app-data', 'app-1', 'report', stableStringify({ ...READ, pageSize: 100, ...(offset ? { offset } : {}) })];
    client.setQueryData(cacheKey(), answer);
    client.setQueryData(cacheKey(2), { ...answer, rows: [{ number: 'O-1007' }], truncated: false, offset: 2 });
    return render(
        <QueryClientProvider client={client}>
            <DataProvider appId="app-1">
                <RowsBehindPanel read={read} title="March 2026" onClose={onClose} />
            </DataProvider>
        </QueryClientProvider>,
    );
}

describe('the rows behind a number', () => {
    it('writes a field name as a person would, and leaves a name that already reads as one', () => {
        expect(humanize('ordered_on')).toBe('Ordered on');
        expect(humanize('Bedrag')).toBe('Bedrag');
        expect(humanize('Ordered on')).toBe('Ordered on');
    });

    it('writes numbers, days and yes/no in the language of the person', () => {
        const [, amount, day, paid] = answer.columns;
        expect(cellText(amount, 2100.5, 'nl', t)).toBe('2.100,5');
        expect(cellText(amount, 2100.5, 'en', t)).toBe('2,100.5');
        expect(cellText(day, '2026-03-05', 'nl', t)).toBe('5 mrt 2026');
        expect(cellText(day, '2026-03-21T00:00:00.000Z', 'en', t)).toBe('Mar 21, 2026');
        expect(cellText(paid, true, 'nl', t)).toBe('Yes');
        expect(cellText(amount, null, 'nl', t)).toBe('–');
    });

    it('uses the app day for timestamps, even at UTC midnight', () => {
        const col = { ...answer.columns[2], withTime: true };
        expect(cellText(col, '2026-04-30T22:04:00.000Z', 'nl', t, 'Europe/Amsterdam')).toContain('1 mei 2026');
        expect(cellText(col, '2026-04-01T00:00:00.000Z', 'nl', t, 'America/Los_Angeles')).toContain('31 mrt 2026');
        expect(cellText(col, '2026-04-01T00:00:00.000Z', 'nl', t, 'unknown/zone')).toBe('2026-04-01T00:00:00.000Z');
    });

    it('pages by the actual server limit and goes back without carrying a local search across pages', async () => {
        const user = userEvent.setup();
        renderPanel(() => {});
        const prev = () => screen.getByRole('button', { name: 'Previous page' });
        const next = () => screen.getByRole('button', { name: 'Next page' });
        expect(prev()).toBeDisabled();
        await user.type(screen.getByRole('searchbox'), '1006');
        await user.click(next());
        expect(screen.getByText('O-1007')).toBeInTheDocument();
        expect(screen.getByText('3–3 of 3')).toBeInTheDocument();
        expect(next()).toBeDisabled();
        await user.click(prev());
        expect(screen.getByText('O-1005')).toBeInTheDocument();
        expect(screen.getByRole('searchbox')).toHaveValue('');
    });

    it('opens as a dialog with the count, says when the list is cut, and closes on Escape', () => {
        const onClose = vi.fn();
        renderPanel(onClose);
        const dialog = screen.getByRole('dialog', { name: 'Rows behind this number' });
        expect(dialog.textContent).toContain('March 2026');
        expect(dialog.textContent).toContain('The first 2 of 3 rows');
        expect(dialog.textContent).toContain('Ordered on');
        expect(dialog.textContent).not.toMatch(/ordered_on/);
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(onClose).toHaveBeenCalled();
    });

    it('keeps every label with its own value on phones, including after a search', async () => {
        const user = userEvent.setup();
        const original = window.matchMedia;
        const media = vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
            ...original(query), matches: query === '(max-width: 767px)',
        }));
        try {
            renderPanel(vi.fn());
            expect(screen.queryByRole('table')).toBeNull();
            const rows = screen.getAllByRole('listitem');
            expect(rows).toHaveLength(2);
            expect(rows[0]).toHaveTextContent('NumberO-1005');
            expect(rows[0]).toHaveTextContent('BetaaldYes');
            expect(rows[1]).toHaveTextContent('Bedrag640');
            await user.type(screen.getByRole('searchbox'), '1006');
            expect(screen.getByRole('listitem')).toHaveTextContent('NumberO-1006');
            expect(screen.queryByText('O-1005')).toBeNull();
        } finally {
            media.mockRestore();
        }
    });

    it('searches only the loaded rows and keeps the original count visible', async () => {
        const user = userEvent.setup();
        renderPanel(() => {});
        const search = screen.getByRole('searchbox', { name: 'Search the loaded rows' });
        await user.type(search, 'o-1006');
        expect(screen.getByText('O-1006')).toBeInTheDocument();
        expect(screen.queryByText('O-1005')).toBeNull();
        expect(screen.getByText('The first 2 of 3 rows')).toBeInTheDocument();
        await user.type(search, '0');
        expect(screen.getByText(/No matching rows/)).toBeInTheDocument();
        await user.clear(search);
        expect(screen.getByText('O-1005')).toBeInTheDocument();
    });

    it('renders nothing while no read is asked for', () => {
        renderPanel(() => {}, null);
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('plainMeasureOf: the number a column stands for', () => {
    it('a plain measure is listable; a variant, a share or an unknown column is not', () => {
        const measures = ['revenue', { measure: 'cost', as: 'spend' }, { measure: 'revenue', variant: { compare: 'previousYear' }, as: 'change' }, { measure: 'orders', share: 'total', as: 'portion' }];
        expect(plainMeasureOf(measures, 'revenue')).toBe('revenue');
        expect(plainMeasureOf(measures, 'spend')).toBe('cost');
        expect(plainMeasureOf(measures, 'change')).toBeNull();
        expect(plainMeasureOf(measures, 'portion')).toBeNull();
        expect(plainMeasureOf(measures, 'nothing')).toBeNull();
        expect(plainMeasureOf(['revenue'], null)).toBe('revenue');
        expect(plainMeasureOf(measures, null)).toBeNull();
    });
});
