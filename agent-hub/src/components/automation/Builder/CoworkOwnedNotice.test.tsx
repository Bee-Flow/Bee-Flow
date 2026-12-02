import { render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import CoworkOwnedNotice from './CoworkOwnedNotice';
import useBuilderHydration, { coworkItemOf } from './useBuilderHydration';
import { unwrapRow } from './unwrapRow';
import type { AutomationBuilderState } from '@/hooks/useAutomationBuilderStream';
import { queryWrapper } from '@/test/queryWrapper';

/**
 * The steps Cowork made for one of its tasks open no builder in Studio: the server answers 404
 * `automation_cowork_owned` (with the task for its owner), the hydration hook says so, and the shell shows a notice
 * that links to the task instead.
 */

const refusal = (code: string, refusalBody: Record<string, unknown> | null = null) => Object.assign(new Error('Not found'), { status: 404, code, refusal: refusalBody });

describe('coworkItemOf', () => {
    it('names the task of a Cowork refusal, an empty one when it names none, and nothing for any other error', () => {
        expect(coworkItemOf(refusal('automation_cowork_owned', { coworkItemId: 'item-7' }))).toBe('item-7');
        expect(coworkItemOf(refusal('automation_cowork_owned'))).toBe('');
        expect(coworkItemOf(refusal('automation_forbidden'))).toBeNull();
        expect(coworkItemOf(new Error('network'))).toBeNull();
    });
});

describe('useBuilderHydration on Cowork\'s own steps', () => {
    const hydration = (apiGetOne: (id: string) => Promise<unknown>) => renderHook(() => useBuilderHydration({
        state: { automationId: null } as unknown as AutomationBuilderState,
        automationId: 'a1', apiGetOne, unwrapRow, isStep: true, hydrate: vi.fn(), hydrateLastRun: vi.fn(),
    }), { wrapper: queryWrapper() });

    it('reports the task and loads no automation', async () => {
        const { result } = hydration(() => Promise.reject(refusal('automation_cowork_owned', { coworkItemId: 'item-7' })));
        await waitFor(() => expect(result.current.coworkItemId).toBe('item-7'));
        expect(result.current.serverAutomation).toBeNull();
    });

    it('an ordinary automation is no Cowork task', async () => {
        const { result } = hydration(() => Promise.resolve({ automation: { id: 'a1', title: 'Mine' } }));
        await waitFor(() => expect(result.current.serverAutomation?.id).toBe('a1'));
        expect(result.current.coworkItemId).toBeNull();
    });
});

describe('CoworkOwnedNotice', () => {
    it('links to the task and goes back to the list', async () => {
        const onBack = vi.fn();
        render(<CoworkOwnedNotice itemId="item-7" onBack={onBack} />);
        expect(screen.getByRole('link', { name: 'Open the task' }).getAttribute('href')).toBe('/app/cowork/item-7');
        await userEvent.click(screen.getByRole('button', { name: 'Back to automations' }));
        expect(onBack).toHaveBeenCalledOnce();
    });

    it('without a task to name, it only says where such steps live', () => {
        render(<CoworkOwnedNotice itemId="" onBack={null} />);
        expect(screen.getByTestId('cowork-owned-notice').textContent).toContain('These steps belong to a Cowork task');
        expect(screen.queryByRole('link')).toBeNull();
    });
});
