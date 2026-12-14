import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmptyRuns, MoreRuns } from './RunListFeedback';
import type { RunLogFilters } from './RunLogFilterControls';

const filters: RunLogFilters = { range: '7d', automationId: null, mode: 'live', trigger: null, status: 'all' };
afterEach(cleanup);

describe('the runs list without matches', () => {
    it('clears the selection without changing the chosen period', async () => {
        const setFilters = vi.fn();
        const narrowed = { ...filters, automationId: 'saved', trigger: 'manual', status: 'error' };
        render(<EmptyRuns scope="global" filters={narrowed} setFilters={setFilters} />);
        expect(screen.getByRole('status')).toHaveTextContent('No runs match these filters.');
        await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
        expect(setFilters.mock.calls[0][0](narrowed)).toEqual(filters);
    });

    it('lets a dry-run user reach tests without guessing that they are hidden', async () => {
        const setFilters = vi.fn();
        render(<EmptyRuns scope="automation" filters={filters} setFilters={setFilters} />);
        expect(screen.getByRole('status')).toHaveTextContent('No live runs found.');
        await userEvent.click(screen.getByRole('button', { name: 'Show test runs' }));
        expect(setFilters.mock.calls[0][0](filters)).toEqual({ ...filters, mode: 'dry_run' });
    });

    it('does not offer a test switch for building blocks, whose runs are all tests', () => {
        render(<EmptyRuns scope="step" filters={filters} setFilters={vi.fn()} />);
        expect(screen.queryByRole('button', { name: 'Show test runs' })).toBeNull();
    });

    it('offers a manual retry if the next page failed', async () => {
        const onMore = vi.fn();
        render(<MoreRuns loading={false} failed onMore={onMore} />);
        expect(screen.getByRole('alert')).toHaveTextContent('Could not load older runs.');
        expect(onMore).not.toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(onMore).toHaveBeenCalledOnce();
    });
});
