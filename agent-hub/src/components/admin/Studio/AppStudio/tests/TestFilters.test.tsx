import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { focusManager } from '@tanstack/react-query';
import { ApiError } from '@/api/client';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import toast from '@/components/shared/Toast';
import { tParams } from '@/test/i18n';
import type { TranslateFn } from '@/hooks/useTranslation';
import { asBuilder } from '../collab/buildRights.testkit';
import TestsView from './TestsView';
import type { TestsApi, TestsList, TestsRun, TestSummary } from './testsApi';
import { runBody } from './testsApi';
import { allTests, roundIsCurrent, selectForView } from './testSelection';
import { currentOutcomes, indexOutcomes, runAllSentence } from './testsModel';

const t = tParams as unknown as TranslateFn;
const test = (id: string, over: Partial<TestSummary> = {}): TestSummary => ({
    id, kind: 'action', target: { actionId: 'act_send' }, label: 'Send', name: id,
    status: 'passed', revision: 1, origin: 'person', intent: null, confirmed: false, coverage: 'unconfirmed',
    lastRunAt: null, lastRunId: null, ...over,
});
const initial = [
    test('sent'),
    test('wrong total', { status: 'failed', intent: 'Check the invoice' }),
    test('missing mock', { status: 'error' }),
    test('button hidden', { status: 'not_run', previousStatus: 'failed', stale: true, kind: 'screen', target: { screenId: 'home' } }),
    test('timed out', { status: 'infra' }),
    test('new case', { status: 'not_run' }),
];
const list = (tests = initial): TestsList => ({
    tests, releaseId: 'r1', definitionVersion: 5, coverage: { actions: { total: 1, covered: 1, uncovered: [] } },
});
const empty: TestsRun = {
    ok: false, verdict: 'not_run', releaseId: 'r1', selection: { mode: 'fast', total: initial.length, selected: 0, omitted: initial.length },
    tests: [], failures: [], summary: { total: 0, passed: 0, failed: 0, error: 0, infra: 0, notRun: 0 },
};

function setup(opts: { builder?: boolean; disabled?: boolean } = {}) {
    const api = {
        list: vi.fn(async () => list()), run: vi.fn(async () => empty),
        get: vi.fn(), create: vi.fn(), revise: vi.fn(), confirm: vi.fn(), remove: vi.fn(),
        baseline: vi.fn(), approveBaseline: vi.fn(), dropBaselineProposal: vi.fn(),
    } satisfies TestsApi;
    const view = <TestsView api={api} appId="orders" actionIds={['act_send']} disabled={opts.disabled} />;
    renderWithClient(opts.builder ? asBuilder(view) : view);
    return { api, user: userEvent.setup() };
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('running a selection', () => {
    it('retries previous failures, errors and interruptions across a change, with a precise id list', async () => {
        const { api, user } = setup();
        await user.click(await screen.findByRole('button', { name: /Needs attention/ }));
        expect(screen.getAllByTestId('test-row')).toHaveLength(4);
        await user.click(screen.getByRole('button', { name: 'Retry (4)' }));
        await waitFor(() => expect(api.run).toHaveBeenCalledWith('orders', {
            tier: 'full', only: ['wrong total', 'missing mock', 'button hidden', 'timed out'], expectVersion: 5, expectReleaseId: 'r1',
        }));
    });

    it('intersects status, type and search, never running everything on a zero match', async () => {
        const { api, user } = setup();
        await user.click(await screen.findByRole('button', { name: /Needs attention/ }));
        await user.selectOptions(screen.getByRole('combobox', { name: 'Test type' }), 'screen');
        expect(screen.getByTestId('test-row')).toHaveTextContent('button hidden');
        await user.type(screen.getByRole('searchbox'), 'invoice');
        expect(screen.getByText('No matching tests')).toBeVisible();
        expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Clear filters' }));
        expect(screen.getAllByTestId('test-row')).toHaveLength(initial.length);
        await user.type(screen.getByRole('searchbox'), 'INVOICE');
        await user.click(screen.getByRole('button', { name: 'Run selection (1)' }));
        await waitFor(() => expect(api.run).toHaveBeenCalledWith('orders', expect.objectContaining({ only: ['wrong total'] })));
    });

    it('shows no work separately from success and keeps Run all independent of the current filter', async () => {
        const success = vi.spyOn(toast, 'success');
        const { api, user } = setup();
        await user.click(await screen.findByRole('button', { name: 'Quick check' }));
        expect(await screen.findByText(/No tests needed a quick check/)).toBeVisible();
        expect(success).not.toHaveBeenCalled();
        expect(api.run).toHaveBeenCalledWith('orders', { tier: 'fast', expectReleaseId: 'r1', expectVersion: 5 });
        await user.click(screen.getByRole('button', { name: /Needs attention/ }));
        await user.click(screen.getByRole('button', { name: 'Run all' }));
        await waitFor(() => expect(api.run).toHaveBeenLastCalledWith('orders', { tier: 'full', expectReleaseId: 'r1', expectVersion: 5 }));
    });

    it('reports the actual selection and makes errors easy to locate after a partial run', async () => {
        const { api, user } = setup();
        api.run.mockResolvedValueOnce({
            ...empty, verdict: 'infra', selection: { mode: 'fast', total: 6, selected: 3, omitted: 3 },
            summary: { total: 3, passed: 1, failed: 0, error: 0, infra: 1, notRun: 1 },
        });
        await user.click(await screen.findByRole('button', { name: 'Quick check' }));
        expect(await screen.findByText('Quick check · 3 of 6 tests · 1 passed · 1 interrupted · 1 skipped')).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Show issues' }));
        expect(screen.getByRole('button', { name: /Needs attention/ })).toHaveAttribute('aria-pressed', 'true');
    });

    it('refreshes an MCP result with a useful diagnostic without retaining raw observed values', async () => {
        const { api, user } = setup();
        await screen.findAllByTestId('test-row');
        api.list.mockResolvedValue(list([test('Latest MCP test', { status: 'error', lastResult: { roundId: 'another', ms: 14, code: 'needs_mock', paths: [] } })]));
        await user.click(screen.getByRole('button', { name: 'Refresh tests and results' }));
        await screen.findByText('Latest MCP test');
        expect(within(screen.getByTestId('test-row')).getByText(/needs a mock response/)).toBeVisible();
        expect(api.run).not.toHaveBeenCalled();
    });

    it('returning from MCP immediately drops a deleted test and hides its cached details', async () => {
        const { api, user } = setup();
        const saved = initial[1]!;
        api.get.mockResolvedValue({ test: { ...saved, spec: { expect: [] } }, revisions: [] });
        await user.click(await screen.findByText(saved.name));
        expect(await screen.findByLabelText('What it protects')).toHaveValue(saved.intent);
        api.get.mockRejectedValue(new ApiError('Not found', { status: 404 }));
        api.list.mockResolvedValue(list(initial.filter(item => item.id !== saved.id)));
        try {
            act(() => { focusManager.setFocused(false); });
            act(() => { focusManager.setFocused(true); });
            expect(await screen.findByText(/This test is no longer available/)).toBeVisible();
            await waitFor(() => expect(screen.getAllByTestId('test-row')).toHaveLength(initial.length - 1));
            expect(screen.queryByLabelText('What it protects')).toBeNull();
            expect(api.run).not.toHaveBeenCalled();
            expect(api.remove).not.toHaveBeenCalled();
        } finally {
            act(() => { focusManager.setFocused(undefined); });
        }
    });

    it('keeps new execution controls behind the existing role and busy checks', async () => {
        const { user, api } = setup({ builder: true });
        await user.click(await screen.findByRole('button', { name: /Needs attention/ }));
        expect(screen.queryByRole('button', { name: /Quick check|Retry|Run selection/ })).toBeNull();
        expect(api.run).not.toHaveBeenCalled();
        cleanup();
        setup({ disabled: true });
        await user.click(await screen.findByRole('button', { name: /Needs attention/ }));
        for (const name of ['Retry (4)', 'Quick check', 'Run all']) expect(screen.getByRole('button', { name })).toBeDisabled();
    });
});

describe('selection boundaries', () => {
    it('keeps explicit empty arrays, and uses server predicates for more than 50 matches without widening a text search', () => {
        expect(runBody([])).toEqual({ tier: 'full', only: [] });
        expect(runAllSentence({ total: 0, passed: 0 }, t)).toBe('No tests ran.');
        const rows = Array.from({ length: 51 }, (_, n) => test('case ' + n, { status: 'error' }));
        const filters = { ...allTests, group: 'issues', kind: 'action' } as const;
        expect(selectForView(rows, filters, {}, {}, t).request).toEqual({ kind: 'action', status: 'issues' });
        expect(selectForView(rows, { ...filters, query: 'case' }, {}, {}, t).request).toBeNull();
    });

    it('discards local failure details when another client reruns the same revision without an action log', () => {
        const outcome = { id: 'a', name: 'A', status: 'failed', revision: 1, failures: [] } as const;
        const round = { ...empty, selection: undefined, tests: [{ ...outcome, failures: [] }], roundId: 'old' };
        const latest = [test('a', { lastResult: { roundId: 'fresh', ms: 27, paths: [] } })];
        expect(roundIsCurrent(round, latest, 'r1')).toBe(false);
        expect(currentOutcomes(list(latest), indexOutcomes(round.tests, 'r1', 'old'))).toEqual({});
    });
});
