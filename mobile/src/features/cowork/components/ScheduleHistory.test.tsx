/**
 * A task's runs in plain words, and a failed run put aside. A row says the run's status and one line (the server's own
 * sentence over the raw error); opened, its result is Markdown. A failed run that "Waiting for you" carries can be put
 * aside, which sends `dismiss` for exactly that run.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { ApiError, api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { FailedRunCard } from './FailedRunCard';
import { ScheduleHistory } from './ScheduleHistory';

jest.setTimeout(60_000);
jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter());
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const RUNS = [
    { id: 'r2', status: 'error', error: 'ECONNRESET 10.0.0.1', plain: 'Step “Read mail” could not sign in to Outlook.', startedAt: '2026-12-02T08:00:00Z' },
    { id: 'r1', status: 'success', producedOutput: true, result: '## Digest\n\n- **Three** new orders', startedAt: '2026-12-01T08:00:00Z' },
    { id: 'r0', status: 'success', producedOutput: false, startedAt: '2026-11-30T08:00:00Z' },
];

beforeEach(() => {
    jest.clearAllMocks();
    (api.get as jest.Mock).mockRejectedValue(new ApiError('HTTP 404', { status: 404 }));
});

describe('ScheduleHistory', () => {
    it('says each run in the task words, the server sentence before the raw error', async () => {
        await renderScreen(<ScheduleHistory scheduleId="c1" runCount={3} runs={RUNS} />);
        expect(screen.getByText('Failed')).toBeTruthy();
        expect(screen.getByText('Step “Read mail” could not sign in to Outlook.')).toBeTruthy();
        expect(screen.queryByText(/ECONNRESET/)).toBeNull();
        expect(screen.getByText('Digest')).toBeTruthy();
        expect(screen.getByText('Nothing to do')).toBeTruthy();
        expect(screen.getByText('Nothing to do this time.')).toBeTruthy();
    });

    it('opens a run to its whole result as Markdown, and its raw error only under technical details', async () => {
        await renderScreen(<ScheduleHistory scheduleId="c1" runCount={3} runs={RUNS} />);
        await fireEvent.press(screen.getByTestId('cowork-run-r1'));
        expect(await screen.findByText('Three')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('cowork-run-r2'));
        expect(await screen.findByText('Technical details: ECONNRESET 10.0.0.1')).toBeTruthy();
    });
});

describe('FailedRunCard', () => {
    const needs = (list: unknown[]) => (api.get as jest.Mock).mockImplementation((path: string) => Promise.resolve(path.includes('needs') ? { needs: list } : []));

    it('puts the failed run aside', async () => {
        needs([{ kind: 'failed', itemId: 'c1', title: 'Digest', runId: 'r2', plan: null, reason: null }]);
        (api.post as jest.Mock).mockResolvedValue({ run: { id: 'r2' }, followUpRunId: null });
        await renderScreen(<FailedRunCard scheduleId="c1" />);
        expect(await screen.findByText('The last run failed.')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('cowork-failed-run-aside'));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/runs/r2/review', { action: 'dismiss' }));
        expect(await screen.findByText('Fine, I put it aside.')).toBeTruthy();
    });

    it('shows nothing for another task, or for a need without a run', async () => {
        needs([
            { kind: 'failed', itemId: 'c2', title: 'Other', runId: 'r9', plan: null },
            { kind: 'failed', itemId: 'c1', title: 'Digest', runId: null, plan: null },
        ]);
        await renderScreen(<FailedRunCard scheduleId="c1" />);
        await waitFor(() => expect(api.get).toHaveBeenCalled());
        expect(screen.queryByTestId('cowork-failed-run')).toBeNull();
    });
});
