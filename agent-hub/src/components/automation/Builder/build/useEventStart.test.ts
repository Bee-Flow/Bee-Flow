import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useEventStart } from './useEventStart';

const pick = { kind: 'trigger', triggerKind: 'app_event' };
const providers = [{
    id: 'nextcloud', label: 'Nextcloud', events: [
        { id: 'file.new' },
        { id: 'share.created', deliverability: 'connector' },
    ],
}];
const catalog = { triggers: [{ kind: 'app_event', providers }] };
const options = { position: { x: 45, y: 100 } };
type State = Parameters<typeof useEventStart>[0];

function pending(initial?: Partial<State>) {
    const insert = vi.fn();
    const props: State = { insert, locked: false, catalog, automationId: 'draft', ...initial };
    const { result, rerender } = renderHook(useEventStart, { initialProps: props });
    act(() => result.current.addStepAt(pick, options));
    return { insert, result, update: (delta: Partial<State>) => rerender({ ...props, ...delta }) };
}

describe('Choosing a start from the canvas', () => {
    it('makes no edit on opening or cancelling', () => {
        const { insert, result } = pending();
        expect(result.current.picker?.providers[0].events.map(e => e.id)).toEqual(['file.new']);
        act(() => result.current.picker?.onClose());
        expect(result.current.picker).toBeNull();
        expect(insert).not.toHaveBeenCalled();
    });
    it('rechecks the choice before inserting and retains the requested placement', () => {
        const { insert, result } = pending();
        act(() => result.current.picker?.onPick('nextcloud', 'share.created'));
        expect(insert).not.toHaveBeenCalled();
        act(() => result.current.picker?.onPick('nextcloud', 'file.new'));
        expect(result.current.picker).toBeNull();
        expect(insert).toHaveBeenCalledWith({ ...pick, appEvent: { provider: 'nextcloud', event: 'file.new' } }, options);
    });
    it('cannot use a grant removed while the picker was open', () => {
        const { insert, result, update } = pending();
        update({ catalog: { triggers: [] } });
        act(() => result.current.picker?.onPick('nextcloud', 'file.new'));
        expect(insert).not.toHaveBeenCalled();
    });
    it.each([{ automationId: 'other' }, { scopeKey: 'layer' }, { locked: true }, { start: { id: 'new', type: 'trigger' } }])(
        'closes when the current document changes (%#)', delta => {
            const { insert, result, update } = pending();
            update(delta);
            expect(result.current.picker).toBeNull();
            update({});
            expect(result.current.picker).toBeNull();
            expect(insert).not.toHaveBeenCalled();
        },
    );
    it('opens an existing app event in place and still lets users add another', () => {
        const { insert, result } = pending({ start: { id: 'start', type: 'trigger', kind: 'app_event' } });
        expect(insert).toHaveBeenCalledWith(pick, options);
        expect(result.current.picker).toBeNull();
        act(() => result.current.addStepAt({ ...pick, asSecondaryTrigger: true }));
        expect(result.current.picker).toBeTruthy();
        expect(insert).toHaveBeenCalledTimes(1);
    });
});
