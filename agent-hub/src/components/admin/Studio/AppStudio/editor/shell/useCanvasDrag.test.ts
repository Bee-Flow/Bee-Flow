import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { DragOverEvent, DragStartEvent } from '@dnd-kit/core';
import type { AppDefinition } from '../../inspector/appDefinition';
import type { AppEditorAction } from '../../state/appEditorState';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useCanvasDrag } from './useCanvasDrag';

// A checkbox that sits just after a form, in the same section.
const definition = {
    screens: [{
        id: 'scr_1',
        sections: [{
            id: 'sec_1',
            children: [
                {
                    id: 'cmp_form', type: 'form', props: {}, style: {},
                    children: [
                        { id: 'cmp_name', type: 'input_text', props: {}, style: {} },
                        { id: 'cmp_date', type: 'input_date', props: {}, style: {} },
                        { id: 'cmp_send', type: 'button', props: {}, style: {} },
                    ],
                },
                { id: 'cmp_check', type: 'input_checkbox', props: {}, style: {} },
            ],
        }],
    }],
} as unknown as AppDefinition;

const t = ((_key: string, fallback?: string) => fallback ?? '') as unknown as TranslateFn;
const active = { id: 'cmp_check', data: { current: { type: 'node', node: { type: 'input_checkbox' } } } };

function setup() {
    const definitionRef = { current: definition as AppDefinition | null };
    const dispatch = vi.fn((action: AppEditorAction) => {
        if (action.type === 'set_definition') definitionRef.current = action.definition;
    });
    const { result } = renderHook(() => useCanvasDrag({
        t, dispatch, definitionRef, screenIdRef: { current: 'scr_1' },
        commitDefinition: vi.fn(), commitFrom: vi.fn(), streamLock: false,
        setActiveDrag: vi.fn(), setDropHint: vi.fn(),
    }));
    result.current.handleDragStart({ active } as unknown as DragStartEvent);
    const over = (id: string, delta = { x: 0, y: 120 }) => result.current.handleDragOver(
        { active, over: { id }, delta } as unknown as DragOverEvent,
    );
    const previews = () => dispatch.mock.calls.filter(([a]) => a.type === 'set_definition').length;
    return { over, previews };
}

describe('useCanvasDrag drag-over preview', () => {
    it('does not follow a target change that its own preview caused while the pointer stood still', () => {
        const { over, previews } = setup();
        // The pointer reaches a form field: the checkbox is previewed into the form.
        over('cmp_date');
        expect(previews()).toBe(1);
        // That preview reflows the form, so the same pointer position is now over the
        // form's own padding, then over the field again, and so on. Each flip used to
        // dispatch a new definition, which reflowed again: an update loop that ended
        // in React's maximum update depth error.
        for (let i = 0; i < 20; i++) {
            over('cmp_form');
            over('cmp_date');
        }
        expect(previews()).toBe(1);
    });

    it('still follows the pointer when it moves to another target', () => {
        const { over, previews } = setup();
        over('cmp_date', { x: 0, y: 120 });
        over('cmp_name', { x: 0, y: 80 });
        expect(previews()).toBe(2);
        over('cmp_form', { x: 0, y: 10 });
        expect(previews()).toBe(3);
    });
});
