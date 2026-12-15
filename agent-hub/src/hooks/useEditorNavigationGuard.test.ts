import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import useEditorNavigationGuard from './useEditorNavigationGuard';
import { getLocation, navigate, useLocation } from '@/router/history';
import { mayNavigate } from '@/utils/unsavedNavigation';
import { useNavigateToPage } from '@/authedApp/useNavigateToPage';

const previous = '/app/studio/forms';
const editor = previous + '/f1/questions?from=test#focus';

function open(guard: (path?: string) => boolean | Promise<boolean>) {
    const hook = renderHook(() => {
        useEditorNavigationGuard(guard);
        return { route: useLocation(), go: useNavigateToPage({ isMobile: false, isConsumerAccount: false }) };
    });
    act(() => navigate(editor, { state: { page: 'studio', testValue: 4 } }));
    return hook;
}

async function back() {
    await act(async () => {
        // The browser moves the address before the popstate event.
        window.history.replaceState(null, '', previous);
        window.dispatchEvent(new PopStateEvent('popstate'));
    });
}

function decision() {
    let resolve!: (ok: boolean) => void;
    const result = new Promise<boolean>(finish => { resolve = finish; });
    return { result, resolve };
}

beforeEach(() => window.history.replaceState(null, '', previous));
describe('leaving a Studio editor', () => {
    it('reports the resolved sidebar path and suppresses duplicate clicks during a decision', async () => {
        const wait = decision();
        const guard = vi.fn(() => wait.result);
        const { result } = open(guard);
        act(() => { result.current.go('studio/automations'); result.current.go('studio/forms'); });
        expect(guard).toHaveBeenCalledTimes(1);
        expect(guard).toHaveBeenCalledWith('/app/studio/automations');
        expect(result.current.route.pathname).toContain('f1');
        await act(async () => { wait.resolve(true); });
        expect(result.current.route.pathname).toBe('/app/studio/automations');
    });

    it('holds the route and restores state and the full address on Stay, then allows Back', async () => {
        const wait = decision();
        const guard = vi.fn(() => wait.result);
        const { result } = open(guard);
        await back();
        expect(guard).toHaveBeenCalledWith(previous);
        expect(getLocation().pathname).toContain('f1');
        await act(async () => { wait.resolve(false); });
        expect(window.location.href).toBe(window.location.origin + editor);
        expect(window.history.state).toEqual({ page: 'studio', testValue: 4 });
        expect(result.current.route.hash).toBe('#focus');
        guard.mockResolvedValue(true);
        await back();
        expect(result.current.route.pathname).toBe(previous);
        expect(guard).toHaveBeenCalledTimes(2);
    });

    it('does not restore a stale address after unmount or block the next workspace', async () => {
        const wait = decision();
        const { unmount } = open(() => wait.result);
        await back();
        unmount();
        navigate('/app/home');
        await act(async () => { wait.resolve(false); });
        expect(window.location.pathname).toBe('/app/home');
        expect(mayNavigate()).toBe(true);
    });
});
