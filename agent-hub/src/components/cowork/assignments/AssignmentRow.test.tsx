import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import type { CoworkItem } from '@/api/cowork.types';
import AssignmentRow from './AssignmentRow';


const ITEM = { id: 'w1', title: 'Meeting checklist', prompt: '', runCount: 3, lastRunAt: '2026-11-30T08:00:00.000Z', lastStatus: 'success', repeatInterval: 'weekdays', timeOfDay: '09:00' } as CoworkItem;

function row(props: Partial<Parameters<typeof AssignmentRow>[0]> = {}) {
    const onOpen = vi.fn();
    render(<ul><AssignmentRow item={ITEM} status="done" onOpen={onOpen} {...props} /></ul>, { wrapper: queryWrapper() });
    return { onOpen, user: userEvent.setup() };
}

describe('AssignmentRow: the next thing to do beside the status', () => {
    it('a task that ran offers its result', async () => {
        const { onOpen, user } = row();
        await user.click(screen.getByTestId('assignment-view-result'));
        expect(onOpen).toHaveBeenCalledWith('result');
    });

    it('a change that waits for review is offered before the result', async () => {
        const { onOpen, user } = row({ status: 'needs', changeWaits: true });
        expect(screen.queryByTestId('assignment-view-result')).toBeNull();
        await user.click(screen.getByTestId('assignment-review-change'));
        expect(onOpen).toHaveBeenCalledWith('review');
    });

    it('one that goes on running by itself offers the result of its last run', async () => {
        const { onOpen, user } = row({ status: 'scheduled' });
        await user.click(screen.getByTestId('assignment-view-result'));
        expect(onOpen).toHaveBeenCalledWith('result');
    });

    it('one its owner stopped says so, in the word of its page', () => {
        row({ status: 'stopped', item: { ...ITEM, lastStatus: 'stopped' } });
        expect(screen.getByText('Stopped')).toBeVisible();
    });

    it('a task that has not run yet offers neither', () => {
        row({ status: 'scheduled', item: { ...ITEM, runCount: 0, lastRunAt: null, lastStatus: null } });
        expect(screen.queryByTestId('assignment-view-result')).toBeNull();
        expect(screen.queryByTestId('assignment-review-change')).toBeNull();
    });
});
