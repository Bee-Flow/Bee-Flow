import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryWrapper } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import type { CoworkItem } from '@/api/cowork.types';
import AssignmentRow from './AssignmentRow';


const ITEM = { id: 'w1', title: 'Meeting checklist', prompt: '', runCount: 3, lastRunAt: '2026-11-30T08:00:00.000Z', lastStatus: 'success', repeatInterval: 'weekdays', timeOfDay: '09:00' } as CoworkItem;

function row(props: Partial<Parameters<typeof AssignmentRow>[0]> = {}) {
    const onOpen = vi.fn();
    const onDone = vi.fn();
    render(<ul><AssignmentRow item={ITEM} status="done" onOpen={onOpen} onDone={onDone} {...props} /></ul>, { wrapper: queryWrapper() });
    return { onOpen, onDone, user: userEvent.setup() };
}

afterEach(() => vi.unstubAllGlobals());

describe('Pause from the list', () => {
    it('sets the desired state even if the server already paused it in another tab', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ success: true }));
        const { onOpen, onDone, user } = row({ status: 'scheduled', item: { ...ITEM, isActive: true } });
        await user.click(screen.getByRole('button', { name: 'Pause “Meeting checklist”' }));
        await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.stringContaining('is paused')));
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ method: 'PUT', body: { isActive: false } });
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('keeps the task accessible and offers a retry when pausing fails', async () => {
        stubRecordingFetch(() => jsonResponse({}, 409));
        const { user, onDone } = row({ status: 'scheduled', item: { ...ITEM, isActive: true } });
        await user.click(screen.getByRole('button', { name: 'Pause “Meeting checklist”' }));
        await waitFor(() => expect(onDone).toHaveBeenCalledWith(expect.stringContaining('Could not pause')));
        expect(screen.getByRole('button', { name: 'Pause “Meeting checklist”' })).toBeEnabled();
    });
});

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

    it('one that comes back offers the result of its last run and says when that was, while its status is On', () => {
        row({ status: 'scheduled', showLast: true });
        expect(screen.getByTestId('assignment-view-result')).toBeVisible();
        expect(screen.getByTestId('assignment-row')).toHaveTextContent(/Last run: /);
        expect(screen.queryByTestId('cowork-status')).toBeNull();
    });
});

describe('AssignmentRow: its steps are being made', () => {
    it('says Testing with the step, and can be stopped from the row', async () => {
        const calls = stubRecordingFetch(() => jsonResponse({ stopped: true, what: 'making' }));
        const planJob = { id: 'j', kind: 'make', status: 'running', phase: 'trying', step: { number: 2, total: 4, title: 'Read the mail' } } as CoworkItem['planJob'];
        const { user } = row({ status: 'testing', item: { ...ITEM, planJob } });
        expect(screen.getByTestId('cowork-status')).toHaveTextContent('Testing · step 2 of 4');
        await user.click(screen.getByRole('button', { name: 'Stop “Meeting checklist”' }));
        expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/api/cowork/w1/stop'))).toBe(true);
    });
});
