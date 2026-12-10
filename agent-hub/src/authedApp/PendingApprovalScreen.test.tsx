import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { withQueryClient } from '../test/queryWrapper';
import { PendingApprovalScreen } from './shellScreens';

it('waits through an unsuccessful check and continues the same session once approved', async () => {
    vi.useFakeTimers();
    const authUser = { authenticated: true, user: { id: 'member' }, pendingApproval: true };
    const fetchSession = vi.fn(async () => Response.json(authUser));
    vi.stubGlobal('fetch', fetchSession);
    const onSessionChanged = vi.fn();
    try {
        const view = render(withQueryClient(<PendingApprovalScreen user={authUser.user} handleLogout={vi.fn()} onSessionChanged={onSessionChanged} />));
        await act(() => vi.advanceTimersByTimeAsync(100));
        expect(screen.getByRole('heading', { name: 'Awaiting Approval' })).toBeVisible();
        expect(onSessionChanged).not.toHaveBeenCalled();

        fetchSession.mockResolvedValueOnce(Response.json({}, { status: 503 }));
        await act(() => vi.advanceTimersByTimeAsync(15_000));
        expect(onSessionChanged).not.toHaveBeenCalled();

        authUser.pendingApproval = false;
        await act(() => vi.advanceTimersByTimeAsync(15_000));
        expect(onSessionChanged).toHaveBeenCalledExactlyOnceWith(false);
        view.unmount();
        const checks = fetchSession.mock.calls.length;
        await act(() => vi.advanceTimersByTimeAsync(15_000));
        expect(fetchSession).toHaveBeenCalledTimes(checks);
    } finally {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
