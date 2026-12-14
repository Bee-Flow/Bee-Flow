import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import useFlowletScope from './useFlowletScope';

const definition = {
    trigger: { id: 'start' }, steps: [{ id: 'mail' }, { id: 'loop' }],
    layers: {
        contacts: { steps: [{ id: 'mail' }] },
        billing: { trigger: { id: 'invoice' }, steps: [{ id: 'mail' }, { id: 'compute' }] },
    },
};

function setup() {
    const setNdvStepId = vi.fn();
    const { result } = renderHook(() => useFlowletScope({ effectiveDef: definition, setNdvStepId }));
    return { scope: result, setNdvStepId };
}

describe('Reviewing an issue in its own scope', () => {
    it('selects in the correct graph even if the root uses the same id', () => {
        const { scope, setNdvStepId } = setup();
        act(() => scope.current.reviewIssue('layers.billing.steps[mail].inputs.to'));
        expect(scope.current.scopeKey).toBe('billing');
        expect(setNdvStepId).toHaveBeenLastCalledWith('mail');
        act(() => scope.current.reviewIssue('layers.contacts.steps[mail].inputs.to'));
        expect(scope.current.scopeKey).toBe('contacts');
        expect(setNdvStepId).toHaveBeenLastCalledWith('mail');
        act(() => scope.current.reviewIssue('layers.billing.trigger.inputs'));
        expect(setNdvStepId).toHaveBeenLastCalledWith('invoice');
        act(() => scope.current.reviewIssue('steps[loop].body.steps[mail].to'));
        expect(scope.current.scopeKey).toBeNull();
        expect(setNdvStepId).toHaveBeenLastCalledWith('loop');
        act(() => scope.current.setScopeKey('billing'));
        expect(setNdvStepId).toHaveBeenLastCalledWith(null);
    });

    it('does not select a matching field name or a missing flowlet in the root', () => {
        const { scope, setNdvStepId } = setup();
        act(() => scope.current.reviewIssue('layers.gone.steps[mail].to'));
        expect(setNdvStepId).not.toHaveBeenCalledWith('mail');
        act(() => scope.current.reviewIssue('steps[removed].mail'));
        expect(setNdvStepId).toHaveBeenLastCalledWith(null);
        act(() => scope.current.reviewIssue('triggers[start].pinnedOutput'));
        expect(setNdvStepId).toHaveBeenLastCalledWith('start');
    });
});
