import { useState } from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import useAutomationRouting from './useAutomationRouting';

interface Route {
    initialStepId?: string | null;
    initialTaskId?: string | null;
    initialFlowletKey?: string | null;
    ids?: string[];
    history?: boolean;
    lastTestId?: string;
}

function setup(initialProps: Route = {}) {
    const onNavigate = vi.fn();
    const hook = renderHook(({ initialStepId = null, initialTaskId = null, initialFlowletKey = null, ids = ['a', 'b'], history = false, lastTestId }: Route) => {
        const [step, setStep] = useState<string | null>(null);
        const [automation, setAutomation] = useState<string | null>(null);
        const [live, setLive] = useState<string | null>(null);
        const routing = useAutomationRouting({
            initialStepId, initialTaskId, initialFlowletKey,
            embedded: true, onNavigate, automations: ids.map(id => ({ id, isDraft: true,
                draftTest: lastTestId ? { id: lastTestId, mode: 'live', status: 'success', version: 1, startedAt: '2026-10-02T09:00Z' } : null })), activeFromToken: null,
            selectedAutomationId: automation === '' ? live : automation,
            builderAutomationId: automation, liveAutomationId: live,
            builderStepId: step, builderInitialTab: history ? 'history' : null, setBuilderStepId: setStep,
            setBuilderAutomationId: setAutomation, setLiveAutomationId: setLive, setOpeningBuilder: () => {},
        });
        return { ...routing, automation, step, setAutomation, setStep, setLive };
    }, { initialProps });
    return { ...hook, onNavigate };
}

describe('automation editor paths', () => {
    it('links to the draft test from the library without following later list updates', () => {
        const { result, rerender, onNavigate } = setup({ history: true, lastTestId: 'earlier' });
        act(() => result.current.setAutomation('a'));
        expect(onNavigate).toHaveBeenCalledExactlyOnceWith('studio/automations/a?view=runs&run=earlier');
        rerender({ initialTaskId: 'a', history: true, lastTestId: 'newer' });
        expect(onNavigate).toHaveBeenCalledOnce();
    });

    it('moves between block, automation and list in both directions without pushing a second history entry', () => {
        const { result, rerender, onNavigate } = setup({ initialStepId: 'st1' });
        expect(result.current.step).toBe('st1');
        rerender({});
        expect(result.current.step).toBeNull();
        rerender({ initialStepId: 'st1' });
        expect(result.current.step).toBe('st1');
        rerender({ initialTaskId: 'a' });
        expect(result.current.step).toBeNull();
        expect(result.current.automation).toBe('a');
        rerender({ initialStepId: 'st2' });
        expect(result.current.automation).toBeNull();
        expect(result.current.step).toBe('st2');
        expect(onNavigate).not.toHaveBeenCalled();
        act(() => result.current.setStep(null));
        expect(onNavigate).toHaveBeenCalledExactlyOnceWith('studio/automations');
    });

    it('waits for the library and preserves the flowlet in a direct link', () => {
        const direct = { initialTaskId: 'a', initialFlowletKey: 'layer1' };
        const { result, rerender, onNavigate } = setup({ ...direct, ids: [] });
        expect(result.current.automation).toBeNull();
        rerender(direct);
        expect(result.current.automation).toBe('a');
        expect(onNavigate).not.toHaveBeenCalled();
        act(() => result.current.pushBuilderState({ view: 'runs', runId: 'r' }));
        expect(onNavigate).toHaveBeenLastCalledWith('studio/automations/a/layer1?view=runs&run=r', { replace: false });
    });

    it('keeps a just-saved draft mounted when the URL and the library catch up', () => {
        const { result, rerender, onNavigate } = setup();
        act(() => result.current.setAutomation(''));
        act(() => result.current.setLive('saved'));
        expect(onNavigate).toHaveBeenCalledExactlyOnceWith('studio/automations/saved');
        rerender({ initialTaskId: 'saved' });
        rerender({ initialTaskId: 'saved', ids: ['saved'] });
        expect(result.current.automation).toBe('');
        act(() => result.current.setAutomation(null));
        expect(onNavigate).toHaveBeenLastCalledWith('studio/automations');
    });

    it('deduplicates tab reports within an editor and still writes the same view in another', () => {
        const { result, rerender, onNavigate } = setup({ initialTaskId: 'a' });
        const settings = () => result.current.pushBuilderState({ view: 'settings', replace: true });
        act(settings);
        act(settings);
        expect(onNavigate).toHaveBeenCalledExactlyOnceWith('studio/automations/a?view=settings', { replace: true });
        act(() => result.current.setAutomation('b'));
        rerender({ initialTaskId: 'b' });
        act(settings);
        expect(onNavigate).toHaveBeenLastCalledWith('studio/automations/b?view=settings', { replace: true });
    });
});
