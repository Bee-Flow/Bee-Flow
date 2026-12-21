import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useTurnControls } from './useTurnControls';

function setup() {
    const send = vi.fn();
    const flush = vi.fn(async () => undefined);
    const initialProps: Parameters<typeof useTurnControls>[0] = {
        busy: false, send, tierForSend: 'fast', modeOptions: { workMode: 'build' as const },
        autoSend: null, messageCount: 0, pendingPlan: null, dispatch: vi.fn(), setStarting: vi.fn(), beginTurn: vi.fn(),
        definitionRef: { current: null }, screenIdRef: { current: 'orders' }, chromeRef: { current: { flush } },
        selectedNodeId: 'balance', selectedNodeIds: new Set(['balance']),
    };
    const hook = renderHook((props: Parameters<typeof useTurnControls>[0]) => useTurnControls(props), { initialProps });
    return { ...hook, initialProps, send, flush };
}

describe('Retry after a change of editor focus', () => {
    it('saves any edits again but preserves the original selection, intent, model and solo choice', async () => {
        const { result, initialProps, rerender, send, flush } = setup();
        await act(async () => { await result.current.startTurn('Update the title'); });
        expect(send).toHaveBeenLastCalledWith('Update the title', {
            modelTier: 'fast', workMode: 'build', context: { screenId: 'orders', selectedNodeIds: ['balance'], boundTableId: null },
        });
        rerender({
            ...initialProps, tierForSend: 'pro', modeOptions: { workMode: 'plan', team: true },
            selectedNodeId: 'name', selectedNodeIds: new Set(['name']), screenIdRef: { current: 'customers' },
        });
        await act(async () => { result.current.retryLastTurn(); });
        expect(flush).toHaveBeenCalledTimes(2);
        expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
        await act(async () => { await result.current.startTurn('My next request'); });
        expect(send.mock.calls[2][1]).toMatchObject({
            modelTier: 'pro', workMode: 'plan', team: true, context: { screenId: 'customers', selectedNodeIds: ['name'] },
        });
    });

    it('never sends a pending team start through the preceding request’s retry handler', async () => {
        const { result, send } = setup();
        await act(async () => { await result.current.startTurn('First turn'); });
        await act(async () => { result.current.startTeamPlan('plan-1'); });
        await act(async () => { result.current.retryLastTurn(); });
        expect(send).toHaveBeenCalledTimes(2);
        expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ team: true, teamStart: { planId: 'plan-1' } }));
    });
});
