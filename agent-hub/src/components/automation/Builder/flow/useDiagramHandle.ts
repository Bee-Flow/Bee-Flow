import { useEffect, useImperativeHandle, useRef } from 'react';
import type { ForwardedRef, RefObject } from 'react';
import { addedStepViewport, focusGroup, stepFocusViewport } from './addedStepViewport';
import type { Rf, StepId } from './diagramPaneTypes';

/** What a host reaches on the canvas through its ref. */
export interface DiagramPaneHandle {
    getCenter: () => { x: number; y: number };
    focusStep: (stepId: StepId | null | undefined) => void;
    revealAddedStep: (stepId: StepId, target?: 'open' | 'add') => void;
    returnToStep: (stepId: StepId) => void;
}

function focusNode(pane: HTMLElement, id: string, target: 'open' | 'add') {
    const key = target === 'add' ? 'addAfter' : 'stepOpen';
    const buttons = pane.querySelectorAll<HTMLButtonElement>(target === 'add' ? '[data-add-after]' : '[data-step-open]');
    Array.from(buttons).find(button => button.dataset[key] === id)?.focus({ preventScroll: true });
}

function canFocus(pane: HTMLElement, target: 'open' | 'add') {
    const active = pane.ownerDocument.activeElement;
    const canvasActive = pane.contains(active) && !active?.closest('[role="dialog"]');
    const firstStart = target === 'add' && active === pane.ownerDocument.body;
    return (canvasActive || firstStart) && !pane.ownerDocument.querySelector('[aria-modal=true]');
}

/** DiagramPane's imperative handle. */
export function useDiagramHandle(ref: ForwardedRef<DiagramPaneHandle>, wrapperRef: RefObject<HTMLDivElement | null>, rf: Rf, measuredKey: string | null, reducedMotion: boolean) {
    // Only explicit additions without a drop position request a reveal.
    // Wait for React Flow to measure the new id instead of guessing a delay.
    const requested = useRef<{ id: StepId; target: 'open' | 'add' } | null>(null);
    useEffect(() => {
        if (!requested.current) return;
        const { id, target } = requested.current;
        const pane = wrapperRef.current;
        if (!id || !pane || !measuredKey || !rf.getInternalNode(id)?.measured?.width) return;
        requested.current = null;
        // Returning from the + menu puts focus back on the old step.
        // Transfer it to the addition so Enter opens its settings. Keep
        // focus in the ribbon, an editor or any other active dialog.
        if (canFocus(pane, target)) focusNode(pane, id, target);
        const ids = measuredKey.split('\n');
        const pair = ids.length === 2 ? rf.getNodesBounds(ids) : undefined;
        const next = addedStepViewport(rf.getViewport(), pane.getBoundingClientRect(), rf.getNodesBounds([id]), pair);
        if (next) void rf.setViewport(next, { duration: reducedMotion ? 0 : 180 });
    }, [rf, wrapperRef, measuredKey, reducedMotion]);

    useImperativeHandle(ref, () => ({
        revealAddedStep: (id, target = 'open') => { requested.current = { id, target }; },
        returnToStep: (stepId) => {
            requestAnimationFrame(() => {
                const pane = wrapperRef.current;
                if (pane && pane.ownerDocument.activeElement === pane.ownerDocument.body
                    && !pane.ownerDocument.querySelector('[aria-modal=true]')) focusNode(pane, stepId, 'open');
            });
        },
        /**
         * Flow-coordinates for the current viewport center. Used by the
         * slide-in palette when the user clicks (rather than drags) an item
         * — we need a sensible drop position and the canvas center is the
         * least surprising default.
         */
        getCenter: () => {
            const bounds = wrapperRef.current?.getBoundingClientRect();
            if (!bounds) return { x: 0, y: 0 };
            const cx = bounds.left + bounds.width / 2;
            const cy = bounds.top + bounds.height / 2;
            return rf.screenToFlowPosition
                ? rf.screenToFlowPosition({ x: cx, y: cy })
                : { x: bounds.width / 2, y: bounds.height / 2 };
        },
        /**
         * Pan/zoom the viewport to center a specific node — used when the
         * user clicks a validation issue to jump to the node it's about.
         * Highlighting itself is driven by the `highlightedStepId` prop
         * (via NodeRuntimeContext), not by this method.
         */
        focusStep: (stepId) => {
            if (!stepId || !rf.fitView) return;
            const pane = wrapperRef.current;
            const ids = measuredKey?.split('\n') || [];
            const group = focusGroup(ids, stepId, ids.length > 3 ? rf.getEdges() : []);
            const next = pane && group.length
                ? stepFocusViewport(pane.getBoundingClientRect(), rf.getNodesBounds(group), group.length)
                : null;
            const duration = reducedMotion ? 0 : 200;
            if (next) void rf.setViewport(next, { duration });
            else void rf.fitView({ nodes: [{ id: stepId }], duration, maxZoom: 1, padding: 0.5 });
        },
    }), [rf, wrapperRef, reducedMotion, measuredKey]);
}
