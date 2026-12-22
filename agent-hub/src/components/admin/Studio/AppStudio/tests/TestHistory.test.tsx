import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeTestQueryClient, renderWithClient } from '@/test/render';
import { asBuilder } from '../collab/buildRights.testkit';
import TestDetail from './TestDetail';
import { TestHistory } from './TestHistory';
import type { TestsApi } from './testsApi';

const mockApi = () => ({
    history: vi.fn(async () => ({
        runs: [
            { roundId: 'new', finishedAt: '2026-03-19T13:00:00Z', status: 'passed', definitionVersion: 9 },
            { roundId: 'old', finishedAt: '2026-03-19T12:00:00Z', status: 'failed', definitionVersion: 6 },
        ],
    })),
    result: vi.fn(async (_id: string, _test: string, roundId: string) => ({
        tests: [{
            id: 'one', name: 'Saves', status: roundId === 'new' ? 'passed' : 'failed', ms: 14, revision: 1,
            failures: roundId === 'new' ? [] : [{ path: 'vars.saved', op: 'eq', expected: false, actual: { redacted: true, type: 'string' } }],
            currentRevision: 3, wasStatus: 'passed', captured: { sent: 2, effects: 0, wouldWrite: 3 },
            steps: [{ path: 'steps[0]', kind: 'set_variable', status: 'ok', ms: 5, mocked: true, attempts: 2 }],
            runId: roundId === 'new' ? 'sar_2' : 'sar_1',
        }],
    })),
}) as unknown as TestsApi;

afterEach(cleanup);

describe('saved test results', () => {
    it('loads details on demand and lets the owner select an older failure and its action log', async () => {
        const api = mockApi();
        const user = userEvent.setup();
        const open = vi.fn();
        renderWithClient(<TestHistory api={api} testId="one" appId="desk" onOpenRun={open} />);
        expect(api.history).not.toHaveBeenCalled();
        await user.click(screen.getByText('Test run history'));
        const picker = await screen.findByRole('combobox', { name: 'Choose a test run' });
        expect(api.history).toHaveBeenCalledWith('desk', 'one');
        expect(await screen.findByText('App version 9')).toBeVisible();
        await user.selectOptions(picker, 'old');
        expect(await screen.findByText('App version 6')).toBeVisible();
        expect(api.result).toHaveBeenCalledWith('desk', 'one', 'old');
        expect(screen.getByText(/private value/)).toBeVisible();
        expect(screen.queryByText(/redacted/)).toBeNull();
        expect(screen.getByText('Step 1 · Set a variable')).toBeVisible();
        expect(screen.getByText('Completed · Simulated · 2 attempts · 5 ms')).toBeVisible();
        expect(screen.getByText(/The current version is 3/)).toBeVisible();
        expect(screen.getByText('Simulated · Emails (2) · Data changes (3) · Other actions (0)')).toBeVisible();
        expect(screen.getByText(/hidden for privacy/)).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'View action log' }));
        expect(open).toHaveBeenCalledWith('sar_1', expect.objectContaining({ status: 'failed', failures: [expect.objectContaining({ actual: 'private value' })] }));
    });

    it('does not request past runs from a shared builder session', () => {
        const api = mockApi();
        renderWithClient(asBuilder(<TestHistory api={api} testId="one" appId="desk" />));
        expect(screen.queryByText('Test run history')).toBeNull();
        expect(api.history).not.toHaveBeenCalled();
    });

    it('keeps unsaved changes separate when another client saves a revision', async () => {
        const client = makeTestQueryClient();
        const user = userEvent.setup();
        const saved = (revision: number) => ({
            test: {
                id: 'one', name: 'Saves', kind: 'action', target: { actionId: 'save' }, status: 'passed',
                spec: { expect: [{ path: 'ok', op: 'eq', value: true }] }, revision,
                intent: revision === 1 ? 'Initial' : 'Changed in MCP', coverage: 'unconfirmed', confirmed: false,
            }, revisions: [],
        });
        const api = { get: vi.fn(async () => saved(1)), revise: vi.fn() } as unknown as TestsApi;
        const onRun = vi.fn();
        render(<QueryClientProvider client={client}>
            <TestDetail api={api} appId="desk" testId="one" outcome={null} disabled={false}
                actions={[]} actionIds={['save']} words={{}} running={false} onCreated={vi.fn()} onClose={vi.fn()} onRun={onRun} />
        </QueryClientProvider>);
        const intent = await screen.findByLabelText('What it protects');
        await user.type(intent, ' edit');
        act(() => { client.setQueriesData({ queryKey: ['studio-app-test', 'desk', 'one'] }, () => saved(2)); });
        const reset = await screen.findByRole('button', { name: 'Discard my edits and load the saved test' });
        expect(intent).toHaveValue('Initial edit');
        expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Run' })).toBeDisabled();
        await user.click(reset);
        await waitFor(() => expect(intent).toHaveValue('Changed in MCP'));
        expect(screen.getByRole('button', { name: 'Run' })).toBeEnabled();
        expect(api.revise).not.toHaveBeenCalled();
        expect(onRun).not.toHaveBeenCalled();
    });
});
