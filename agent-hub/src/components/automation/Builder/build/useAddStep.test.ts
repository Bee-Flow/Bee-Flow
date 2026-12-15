import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import useAddStep, { type UseAddStepOptions } from './useAddStep';
import type { FlowDefinition } from '../flow/types';

const manual = { kind: 'trigger', triggerKind: 'manual' };
const schedule = { kind: 'trigger', triggerKind: 'schedule' };
const existing = {
    trigger: { id: 'main', type: 'trigger', kind: 'schedule', schedule: { cron: '0 13 * * *' }, position: { x: 200, y: 80 } },
    steps: [], edges: [],
};

function editor(definition: FlowDefinition | null = null, confirmAction = vi.fn(async () => true)) {
    const revealAddedStep = vi.fn(), configureStep = vi.fn(), save = vi.fn();
    const options: UseAddStepOptions = {
        diagramRef: { current: { revealAddedStep } }, configureStep, rootDef: definition, flatDef: definition,
        scopeKey: null, inlineSidecar: new Map(), inlineShift: null, onVisualEditFlat: save, autoMapEnabled: false,
        catalog: {}, realOutputById: null, recordUsage: vi.fn(), confirmAction, t: (_key, fallback) => String(fallback),
    };
    const hook = renderHook(useAddStep, { initialProps: options });
    return {
        add: hook.result.current, revealAddedStep, configureStep, save, confirmAction,
        change: (over: Partial<UseAddStepOptions>) => hook.rerender({ ...options, ...over }),
    };
}

describe('Starting and extending a workflow', () => {
    it('sends a manual start to its next action', () => {
        const ui = editor();
        ui.add(manual);
        expect(ui.revealAddedStep).toHaveBeenCalledWith(ui.save.mock.calls[0][0].trigger.id, 'add');
        expect(ui.configureStep).not.toHaveBeenCalled();
    });
    it.each(['form', 'schedule', 'app_trigger', 'agent_call', 'webhook', 'app_event'])('opens a new %s start to configure it', kind => {
        const ui = editor();
        ui.add({ ...manual, triggerKind: kind });
        expect(ui.configureStep).toHaveBeenCalledWith(ui.save.mock.calls[0][0].trigger.id);
    });
    it('preserves a configured trigger on a second pick of the same kind', () => {
        const ui = editor(existing);
        ui.add(schedule);
        expect(ui.configureStep).toHaveBeenCalledWith('main');
        expect(ui.confirmAction).not.toHaveBeenCalled();
        expect(ui.save).not.toHaveBeenCalled();
    });
    it('confirms a replacement and keeps edits made while the prompt was open', async () => {
        const ui = editor(existing);
        const next = { ...existing, steps: [{ id: 'new', type: 'set' }], edges: [{ from: 'main', to: 'new' }] };
        ui.add(manual);
        expect(ui.save).not.toHaveBeenCalled();
        ui.change({ rootDef: next, flatDef: next });
        await act(async () => {});
        expect(ui.confirmAction).toHaveBeenCalledTimes(1);
        expect(ui.save.mock.calls[0][0]).toMatchObject({ ...next, trigger: { id: 'main', kind: 'manual', position: existing.trigger.position } });
    });
    it('will not replace a different start or write after locking', async () => {
        for (const update of [{ locked: true }, { scopeKey: 'child' }, { flatDef: null }]) {
            const ui = editor(existing);
            ui.add(manual);
            ui.change(update);
            await act(async () => {});
            expect(ui.save).not.toHaveBeenCalled();
        }
    });
    it('positions an extra start on a free row and can wire a step from it', () => {
        const ui = editor(existing);
        ui.add({ kind: 'trigger', triggerKind: 'webhook', asSecondaryTrigger: true });
        const withExtra = ui.save.mock.calls[0][0];
        const second = withExtra.triggers[0];
        expect(second.position.y).toBeGreaterThan(existing.trigger.position.y);
        expect(second.position.x).toBe(existing.trigger.position.x);
        const next = editor(withExtra);
        next.add({ kind: 'set' }, { sourceId: second.id });
        const graph = next.save.mock.calls[0][0];
        expect(graph.steps[0].position.y).toBe(second.position.y);
        expect(graph.edges).toEqual([{ from: second.id, to: graph.steps[0].id }]);
        expect(next.configureStep).toHaveBeenCalledWith(graph.steps[0].id);
    });
    it('adds the exact app source to both primary and additional starts', () => {
        const appEvent = { provider: 'nextcloud', event: 'talk.message.received' };
        const payload = { kind: 'trigger', triggerKind: 'app_event', appEvent };
        const first = editor();
        first.add(payload);
        const primary = first.save.mock.calls[0][0].trigger;
        expect(primary.appEvent).toEqual({ ...appEvent, filter: null });
        const second = editor(existing);
        second.add({ ...payload, asSecondaryTrigger: true });
        const result = second.save.mock.calls[0][0];
        expect(result.trigger).toEqual(existing.trigger);
        expect(result.triggers[0].appEvent).toEqual(primary.appEvent);
        expect(second.configureStep).toHaveBeenCalledWith(result.triggers[0].id);
    });
    it('does not move focus for an explicit drop', () => {
        const ui = editor(existing);
        ui.add({ kind: 'set' }, { sourceId: 'main', position: { x: 800, y: 400 } });
        expect(ui.save).toHaveBeenCalledOnce();
        expect(ui.configureStep).not.toHaveBeenCalled();
        expect(ui.revealAddedStep).not.toHaveBeenCalled();
    });
});
