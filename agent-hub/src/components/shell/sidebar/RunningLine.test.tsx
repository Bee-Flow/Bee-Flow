import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RunningLine, { OPEN_NOTIFICATIONS_EVENT } from './RunningLine';

const t = (_k: string, fallback?: string, vars?: Record<string, string | number>) =>
    (fallback ?? '').replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? ''));

afterEach(() => { vi.restoreAllMocks(); });

describe('the running line', () => {
    it('says how much runs, and is absent while nothing does', () => {
        const { rerender } = render(<RunningLine t={t} count={2} isOpen onFallback={vi.fn()} />);
        expect(screen.getByTestId('sidebar-running')).toHaveTextContent('2 running');
        rerender(<RunningLine t={t} count={0} isOpen onFallback={vi.fn()} />);
        expect(screen.queryByTestId('sidebar-running')).toBeNull();
    });

    it('opens the notifications drawer on Running when the drawer takes the request', async () => {
        const onFallback = vi.fn();
        const take = (e: Event) => { if ((e as CustomEvent).detail?.group === 'running') e.preventDefault(); };
        window.addEventListener(OPEN_NOTIFICATIONS_EVENT, take);
        try {
            render(<RunningLine t={t} count={1} isOpen onFallback={onFallback} />);
            await userEvent.click(screen.getByTestId('sidebar-running'));
            expect(onFallback).not.toHaveBeenCalled();
        } finally {
            window.removeEventListener(OPEN_NOTIFICATIONS_EVENT, take);
        }
    });

    it('opens Cowork when nothing takes the request', async () => {
        const onFallback = vi.fn();
        render(<RunningLine t={t} count={1} isOpen={false} onFallback={onFallback} />);
        expect(screen.getByRole('button', { name: '1 running' })).toBeTruthy();
        await userEvent.click(screen.getByTestId('sidebar-running'));
        expect(onFallback).toHaveBeenCalledTimes(1);
    });
});
