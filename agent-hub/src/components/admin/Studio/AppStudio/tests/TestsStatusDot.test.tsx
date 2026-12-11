import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import TestsStatusDot from './TestsStatusDot';
import type { TestsApi, TestStatus } from './testsApi';

/** The dot beside the save status: the state of the app's tests, and the way to the Tests view. */

function apiWith(statuses: TestStatus[]): TestsApi {
    const tests = statuses.map((status, i) => ({
        id: `t${i}`, kind: 'action', target: { actionId: 'a' }, label: 'Action a', name: `test ${i}`, status, revision: 1,
        origin: 'person' as const, intent: null, confirmed: false, coverage: 'unconfirmed' as const, lastRunAt: null, lastRunId: null,
    }));
    return { list: vi.fn(async () => ({ tests, coverage: { actions: { covered: 0, total: 1, uncovered: [] } } })) } as unknown as TestsApi;
}

beforeEach(() => cleanup());

describe('<TestsStatusDot>', () => {
    it('is red when a test fails, and a click opens the Tests view', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        renderWithClient(<TestsStatusDot appId="app1" onOpen={onOpen} api={apiWith(['passed', 'error'])} />);
        const dot = await screen.findByRole('button', { name: 'A test fails' });
        expect(dot).toHaveAttribute('data-dot', 'failed');
        await user.click(dot);
        expect(onOpen).toHaveBeenCalledTimes(1);
    });

    it('is green only when every test passed, hollow when one did not run to the end', async () => {
        const { unmount } = renderWithClient(<TestsStatusDot appId="app1" onOpen={vi.fn()} api={apiWith(['passed', 'passed'])} />);
        expect(await screen.findByRole('button', { name: 'All tests pass' })).toHaveAttribute('data-dot', 'passed');
        unmount();
        renderWithClient(<TestsStatusDot appId="app1" onOpen={vi.fn()} api={apiWith(['passed', 'infra'])} />);
        expect(await screen.findByRole('button', { name: 'Tests not run since the last change' })).toHaveAttribute('data-dot', 'unknown');
    });

    it('shows nothing for an app without tests, and reads nothing without a query client', async () => {
        const empty = apiWith([]);
        const { container, unmount } = renderWithClient(<TestsStatusDot appId="app1" onOpen={vi.fn()} api={empty} />);
        await vi.waitFor(() => expect(empty.list).toHaveBeenCalled());
        expect(container.querySelector('[data-testid="tests-status-dot"]')).toBeNull();
        unmount();
        const detached = apiWith(['failed']);
        render(<TestsStatusDot appId="app1" onOpen={vi.fn()} api={detached} />);
        expect(detached.list).not.toHaveBeenCalled();
    });
});
