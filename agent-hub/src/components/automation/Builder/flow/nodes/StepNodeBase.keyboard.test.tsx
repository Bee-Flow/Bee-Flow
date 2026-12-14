import userEvent from '@testing-library/user-event';
import { render, screen, cleanup } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import StepNodeBase from './StepNodeBase';
import { NodeRuntimeContext } from '../NodeRuntimeContext';

// Opening a step must bubble to React Flow. Its other actions stay independent.
function renderCard(props = {}) {
    return render(
        <ReactFlowProvider>
            <NodeRuntimeContext.Provider value={{
                pinnedById: new Set(), disabledById: new Set(), triggerIds: new Set(), attachedIds: new Set(),
                typeGroupById: new Map([['s7', 'ai']]),
                stepTypeById: new Map([['s7', 'ai_step']]),
                stepNumberById: new Map([['s7', 7]]),
            }}>
                <StepNodeBase nodeId="s7" icon={null} typeLabel="AI step" name="Forecast" sub="3 years" {...props} />
            </NodeRuntimeContext.Provider>
        </ReactFlowProvider>,
    );
}

const card = () => screen.getByRole('button', { name: /Forecast/ });

describe('a step card can be opened from the keyboard', () => {
    beforeEach(() => cleanup());

    it('is a button with the step\'s own name, not an unnamed focusable div', () => {
        renderCard();
        const el = card();
        expect(el.tagName).toBe('BUTTON');
        expect(el.tabIndex).toBe(0);
        expect(el.querySelector('button')).toBeNull();
        // Name first, then type: the name is what tells one step from the next,
        // and a canvas of eleven "Send e-mail"s is no list at all.
        expect(el.getAttribute('aria-label')).toBe('Forecast, AI step');
    });

    it('announces an unchanged default label only once', () => {
        renderCard({ name: 'AI step' });
        expect(screen.getByRole('button', { name: 'AI step' })).toHaveAttribute('data-step-open', 's7');
    });

    it('falls back to the type, then to a plain word — never to no name at all', () => {
        cleanup();
        renderCard({ name: null });
        expect(screen.getByRole('button', { name: 'AI step' })).toBeTruthy();
        cleanup();
        renderCard({ name: null, typeLabel: null });
        expect(screen.getByRole('button', { name: 'Step' })).toBeTruthy();
    });

    it('Enter and Space click the card, which is what opens the step', async () => {
        const user = userEvent.setup();
        const onClick = vi.fn();
        const { container } = render(
            <ReactFlowProvider>
                {/* Stands in for React Flow's node wrapper: the click has to
                    BUBBLE to reach whoever opens the step. */}
                <div onClick={onClick}>
                    <NodeRuntimeContext.Provider value={{
                        pinnedById: new Set(), disabledById: new Set(), triggerIds: new Set(), attachedIds: new Set(),
                        typeGroupById: new Map(), stepTypeById: new Map(), stepNumberById: new Map(),
                    }}>
                        <StepNodeBase nodeId="s7" icon={null} typeLabel="AI step" name="Forecast" />
                    </NodeRuntimeContext.Provider>
                </div>
            </ReactFlowProvider>,
        );
        const el = screen.getByRole('button', { name: 'Forecast, AI step' });
        el.focus();
        await user.keyboard('{Enter}');
        expect(onClick).toHaveBeenCalledTimes(1);
        await user.keyboard(' ');
        expect(onClick).toHaveBeenCalledTimes(2);
        // Anything else is left to the canvas — arrows pan, Del deletes, and
        // the five single-letter shortcuts live in DiagramPane.
        await user.keyboard('{ArrowRight}a');
        expect(onClick).toHaveBeenCalledTimes(2);
        expect(container).toBeTruthy();
    });

    it('offers the first step on a lone trigger without hover or focus', async () => {
        const user = userEvent.setup();
        const onAddAfter = vi.fn();
        render(
            <ReactFlowProvider>
                <NodeRuntimeContext.Provider value={{
                    primaryTriggerId: 'start',
                    triggerIds: new Set(['start']),
                    stepTypeById: new Map([['start', 'trigger']]),
                }}>
                    <StepNodeBase nodeId="start" icon={null} typeLabel="Trigger" name="Manual" onAddAfter={onAddAfter} />
                </NodeRuntimeContext.Provider>
            </ReactFlowProvider>,
        );
        const action = screen.getByRole('button', { name: 'Add next step' });
        expect(action.textContent).toBe('Add next step');
        await user.click(action);
        expect(onAddAfter).toHaveBeenCalledWith('start');
    });

    it('an action beside the card does not re-open the step', async () => {
        const user = userEvent.setup();
        const onAddAfter = vi.fn();
        // The action buttons have their own handlers; Enter on "Delete step"
        // must delete, not open the step underneath it.
        const onClick = vi.fn();
        render(
            <ReactFlowProvider>
                <div onClick={onClick}>
                    <NodeRuntimeContext.Provider value={{
                        pinnedById: new Set(), disabledById: new Set(), triggerIds: new Set(), attachedIds: new Set(),
                        typeGroupById: new Map(), stepTypeById: new Map(), stepNumberById: new Map(),
                    }}>
                        <StepNodeBase nodeId="s7" icon={null} typeLabel="AI step" name="Forecast" onAddAfter={onAddAfter} />
                    </NodeRuntimeContext.Provider>
                </div>
            </ReactFlowProvider>,
        );
        const inner = screen.getByRole('button', { name: 'Add next step' });
        inner.focus();
        await user.keyboard('{Enter}');
        expect(onAddAfter).toHaveBeenCalledOnce();
        expect(onClick).not.toHaveBeenCalled();
    });
});
