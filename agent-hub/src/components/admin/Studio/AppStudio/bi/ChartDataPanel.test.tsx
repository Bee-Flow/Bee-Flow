import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ChartDataPanel, { deriveChartMapping } from './ChartDataPanel';
import type { ChartMapping } from './ChartDataPanel';

/**
 * The chart panel of a query offers every kind the chart component draws, and a kind that draws one
 * value per name (pie, donut, funnel) keeps one value series.
 */

const COLUMNS = ['month', 'revenue', 'cost'];
const ROWS = [{ month: 'Jan', revenue: 10, cost: 4 }];
const NINE = ['bar', 'line', 'area', 'pie', 'donut', 'combo', 'scatter', 'funnel', 'radar'];

function offeredValues(): string[] {
    const groups = [screen.getAllByRole('radiogroup', { name: 'Chart type' })[0], screen.getByRole('radiogroup', { name: 'More chart types' })];
    return groups.flatMap((g) => within(g).getAllByRole('radio').map((r) => r.textContent?.trim().toLowerCase() || ''));
}

describe('ChartDataPanel', () => {
    it('offers all nine chart kinds', () => {
        render(<ChartDataPanel columns={COLUMNS} rows={ROWS} />);
        expect(offeredValues().sort()).toEqual([...NINE].sort());
    });

    it('keeps one value series when switching to a funnel', async () => {
        const onChange = vi.fn();
        const value: ChartMapping = deriveChartMapping(COLUMNS, ROWS, 'bar');
        expect(value.series).toHaveLength(2);
        render(<ChartDataPanel columns={COLUMNS} rows={ROWS} value={value} onChange={onChange} />);
        await userEvent.click(within(screen.getByRole('radiogroup', { name: 'More chart types' })).getByRole('radio', { name: 'Funnel' }));
        const next = onChange.mock.calls[0][0] as ChartMapping;
        expect(next.chartType).toBe('funnel');
        expect(next.series.map((s) => s.key)).toEqual(['revenue']);
    });

    it('derives a single series for a funnel', () => {
        expect(deriveChartMapping(COLUMNS, ROWS, 'funnel').series.map((s) => s.key)).toEqual(['revenue']);
        expect(deriveChartMapping(COLUMNS, ROWS, 'combo').series.map((s) => s.key)).toEqual(['revenue', 'cost']);
    });
});
