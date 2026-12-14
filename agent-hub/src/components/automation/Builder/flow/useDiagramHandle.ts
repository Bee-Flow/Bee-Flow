import { useEffect, useImperativeHandle, useRef } from 'react';
import type { ForwardedRef, RefObject } from 'react';
import { addedStepViewport } from './addedStepViewport';
import type { Rf, StepId } from './diagramPaneTypes';

/** What a host reaches on the canvas through its ref. */
export interface DiagramPaneHandle {
    getCenter: () => { x: number; y: number };
    focusStep: (stepId: StepId | null | undefined) => void;
    revealAddedStep: (stepId: StepId) => void;
}

/** DiagramPane's imperative handle. */
export function useDiagramHandle(ref: ForwardedRef<DiagramPaneHandle>, wrapperRef: RefObject<HTMLDivElement | null>, rf: Rf, measuredKey: string | null, reducedMotion: boolean) {
    // Only explicit additions without a drop position request a reveal.
    // Wait for React Flow to measure the new id instead of guessing a delay.
    const requested = useRef<StepId | null>(null);
    useEffect(() => {
        const id = requested.current;
        const pane = wrapperRef.current;
        if (!id || !pane || !measuredKey || !rf.getInternalNode(id)?.measured?.width) return;
        requested.current = null;
        // Returning from the + menu puts focus back on the old step.
        // Transfer it to the addition so Enter opens its settings. Keep
        // focus in the ribbon, an editor or any other active dialog.
        const active = pane.ownerDocument.activeElement;
        if (pane.contains(active) && !active?.closest('[role="dialog"]')) {
            const buttons = pane.querySelectorAll<HTMLButtonElement>('[data-step-open]');
            Array.from(buttons).find(button => button.dataset.stepOpen === id)?.focus({ preventScroll: true });
        }
        const ids = measuredKey.split('\n');
        const pair = ids.length === 2 ? rf.getNodesBounds(ids) : undefined;
        const next = addedStepViewport(rf.getViewport(), pane.getBoundingClientRect(), rf.getNodesBounds([id]), pair);
        if (next) void rf.setViewport(next, { duration: reducedMotion ? 0 : 180 });
    }, [rf, wrapperRef, measuredKey, reducedMotion]);

    useImperativeHandle(ref, () => ({
        revealAddedStep: (stepId) => { requested.current = stepId; },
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
            rf.fitView({ nodes: [{ id: stepId }], duration: 300, maxZoom: 1, padding: 0.5 });
        },
    }), [rf, wrapperRef]);
}
