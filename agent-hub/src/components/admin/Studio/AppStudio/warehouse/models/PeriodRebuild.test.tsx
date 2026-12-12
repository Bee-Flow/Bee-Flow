import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { RebuildApi } from '@/api/studioWarehouseRebuild';
import { RefusedError } from '@/api/mutate';
import { TABLE } from './modelTables.testkit';
import PeriodRebuild from './PeriodRebuild';
import { refreshModeText } from './refreshModeWords';

/**
 * The Refreshes tab of a model table: every refresh says how it ran and why, and the owner rebuilds
 * one period of a table with a date field after seeing how many rows it holds.
 */

const english = (_key: string, fallback: string, values: Record<string, string | number> = {}) =>
    Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), fallback);

const DATED = TABLE({ fields: [{ key: 'email', name: 'E-mail', type: 'text' }, { key: 'day', name: 'Order day', type: 'date' }] });

describe('refreshModeText', () => {
    it('says a refresh in parts, a whole one with its reason and a rebuilt period', () => {
        expect(refreshModeText({ mode: 'parts', reason: 'changed', n: 1204, text: '' }, english, 'en-US')).toBe('In parts: 1,204 changed rows.');
        expect(refreshModeText({ mode: 'whole', reason: 'first', text: '' }, english)).toBe('Whole: the first refresh of this table.');
        expect(refreshModeText({ mode: 'whole', reason: 'joined_changed', table: 'Regions (raw)', text: '' }, english)).toBe('Whole: Regions (raw), which it brings columns from, changed.');
        expect(refreshModeText({ mode: 'period', reason: 'period', n: 31, from: '2026-02-01', to: '2026-02-28', text: '' }, english)).toBe('Rebuilt 2026-02-01 to 2026-02-28: 31 rows.');
        expect(refreshModeText({ mode: 'whole', reason: 'something_new', text: 'Whole: something new.' }, english)).toBe('Whole: something new.');
        expect(refreshModeText(null, english)).toBe('');
        expect(refreshModeText({ mode: 'whole', reason: 'storage', parts: 36, text: '' }, english)).toBe('Whole: the table changes between being stored per month and stored whole, which only a whole refresh does. Stored per month, 36 parts.');
        expect(refreshModeText({ mode: 'parts', reason: 'changed', n: 3, parts: 2, text: '' }, english, 'en-US')).toBe('In parts: 3 changed rows. Stored per month, 2 parts.');
    });
});

describe('PeriodRebuild', () => {
    it('counts the rows of a period, asks, then queues the rebuild of that period', async () => {
        const api: RebuildApi = {
            preview: vi.fn(async (_a, _t, p) => ({ ...p, rowsNow: 1200, rowsAfter: 1180 })),
            rebuild: vi.fn(async () => ({ jobId: '42' })),
        };
        const user = userEvent.setup();
        renderWithClient(<PeriodRebuild appId="app-1" table={DATED} api={api} />);
        await user.click(screen.getByText('Rebuild a period'));
        expect(screen.getByRole('button', { name: 'Rebuild this period' })).toBeDisabled();
        await user.type(screen.getByLabelText('From'), '2026-02-01');
        await user.type(screen.getByLabelText('To'), '2026-02-28');
        await user.click(screen.getByRole('button', { name: 'Count the rows' }));
        expect(await screen.findByTestId('period-count')).toHaveTextContent(`This period holds ${(1200).toLocaleString()} rows now and ${(1180).toLocaleString()} after the rebuild.`);
        expect(api.preview).toHaveBeenCalledWith('app-1', DATED.id, { field: 'day', from: '2026-02-01', to: '2026-02-28' });
        await user.click(screen.getByRole('button', { name: 'Rebuild this period' }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('Rebuild 2026-02-01 to 2026-02-28?')).toBeInTheDocument();
        await user.click(within(dialog).getByRole('button', { name: 'Rebuild' }));
        expect(api.rebuild).toHaveBeenCalledWith('app-1', DATED.id, { field: 'day', from: '2026-02-01', to: '2026-02-28' });
    });

    it('says a refused period in words and shows nothing for a table without a date field', async () => {
        const api: RebuildApi = {
            preview: vi.fn(async () => { throw new RefusedError('x', { status: 422, body: { code: 'period_range' } }); }),
            rebuild: vi.fn(async () => ({ jobId: '1' })),
        };
        const user = userEvent.setup();
        const { unmount } = renderWithClient(<PeriodRebuild appId="app-1" table={DATED} api={api} />);
        await user.click(screen.getByText('Rebuild a period'));
        await user.type(screen.getByLabelText('From'), '2026-03-01');
        await user.type(screen.getByLabelText('To'), '2026-02-01');
        await user.click(screen.getByRole('button', { name: 'Count the rows' }));
        expect(await screen.findByText('The period runs from a date to the same or a later date.')).toBeInTheDocument();
        expect(screen.queryByTestId('period-count')).toBeNull();
        unmount();
        renderWithClient(<PeriodRebuild appId="app-1" table={TABLE()} api={api} />);
        expect(screen.queryByTestId('period-rebuild')).toBeNull();
    });
});
