import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkQueue } from './WorkQueue';
import { workList } from './queueModel';

const today = '2026-07-01';
const tasks = [
    { id: 'm', title: 'Inspect', due: '2026-06-30', assignee: 'Max', description: 'Read order 321' },
    { id: 'j', title: 'Draw', due: today, assignee: 'Jo' },
    { id: 'a', title: 'Prepare', due: '2026-07-08' },
    { id: 'b', title: 'Call', due: '2026-06-24', done: true },
    { id: 'c', title: 'Check' },
];

describe('WorkQueue', () => {
    it('does not count completed items as overdue and sorts undated tasks last in both directions', () => {
        for (const reverse of [true, false]) {
            const { counts, rows } = workList(tasks, today, '', 'open', { sort: 'due', reverse });
            expect(counts).toEqual({ all: 5, open: 4, late: 1, today: 1, upcoming: 1, done: 1 });
            expect(rows[rows.length - 1].item.id).toBe('c');
        }
    });
    it('filters by date, reveals details, opens a task, and reports a refused action', async () => {
        const user = userEvent.setup();
        const open = vi.fn(), apply = vi.fn(async () => false);
        render(<WorkQueue items={tasks} today={today} onOpen={open} onAction={apply} />);
        await user.click(screen.getByRole('button', { name: /Overdue/ }));
        expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2);
        await user.click(screen.getByRole('button', { name: /Details/ }));
        expect(screen.getByText('Read order 321')).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Inspect' }));
        expect(open).toHaveBeenCalledWith('m');
        await user.click(screen.getByRole('button', { name: /Complete · Inspect/ }));
        expect(apply).toHaveBeenCalledWith('m');
        expect(await screen.findByRole('alert')).toBeVisible();
    });
    it('supports search, sorting and a read-only mode', async () => {
        const user = userEvent.setup();
        render(<WorkQueue items={tasks} today={today} initialFilter="all" />);
        await user.click(screen.getByRole('button', { name: 'Task' }));
        expect(screen.getAllByRole('rowheader')[0]).toHaveTextContent('Call');
        await user.type(screen.getByRole('searchbox'), '321');
        expect(screen.getAllByRole('rowheader')).toHaveLength(1);
        expect(screen.queryByRole('button', { name: 'Inspect' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Clear search' }));
        expect(screen.getAllByRole('rowheader')).toHaveLength(5);
    });
});
