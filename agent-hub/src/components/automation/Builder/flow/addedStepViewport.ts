import type { Rect, Viewport } from '@xyflow/react';

type Pane = { width: number; height: number };

/**
 * An automatic placement can put the new step outside a laptop canvas.
 * Pan once to include the new card and leave space to reach its + button.
 * Keep the author's zoom and leave visible additions alone. For the very
 * first pair, centre both if they fit together at the current zoom.
 */
export function addedStepViewport(view: Viewport, pane: Pane, step: Rect, firstPair?: Rect): Viewport | null {
    if (!pane.width || !pane.height || !step.width || !step.height) return null;
    const { x, y, zoom } = view;
    const w = step.width * zoom;
    const h = step.height * zoom;
    const left = step.x * zoom + x;
    const top = step.y * zoom + y;
    const gapX = Math.min(48, Math.max(0, (pane.width - w) / 2));
    const gapY = Math.min(64, Math.max(0, (pane.height - h) / 2));
    const clippedX = left < gapX || left + w > pane.width - gapX;
    const clippedY = top < gapY || top + h > pane.height - gapY;
    if (firstPair && firstPair.width * zoom <= pane.width - 2 * gapX && firstPair.height * zoom <= pane.height - 2 * gapY) {
        return {
            x: pane.width / 2 - (firstPair.x + firstPair.width / 2) * zoom,
            y: pane.height / 2 - (firstPair.y + firstPair.height / 2) * zoom,
            zoom,
        };
    }
    if (!clippedX && !clippedY) return null;
    // Keep some of the path leading up to the new card in view.
    const inset = Math.min(pane.width * 0.18, (pane.width - w) / 2);
    return {
        x: clippedX ? (left < gapX ? inset : pane.width - w - inset) - step.x * zoom : x,
        y: clippedY ? (pane.height - h) / 2 - step.y * zoom : y,
        zoom,
    };
}

type Connection = { source: string; target: string };

function neighbours(ids: string[], selected: string, edges: Connection[]): string[] {
    const adjacent = new Set<string>();
    for (const { source, target } of edges) {
        if (source === selected) adjacent.add(target);
        if (target === selected) adjacent.add(source);
    }
    return ids.filter(id => id !== selected && adjacent.has(id));
}

/** Prefer a short path around the current step. At the start or end of a
 * chain, include one more link when it is unambiguous. Do not choose one
 * arm of a fork, and do not force a zoom-out to include a distant card. */
export function focusGroup(ids: string[], selected: string, edges: Connection[]): string[] {
    if (!ids.includes(selected) || ids.length < 2) return [];
    if (ids.length <= 3) return ids;
    const direct = neighbours(ids, selected, edges);
    if (!direct.length || direct.length > 2) return [];
    const connected = new Set([selected, ...direct]);
    if (direct.length === 1) {
        const beyond = neighbours(ids, direct[0], edges).filter(id => id !== selected);
        if (beyond.length === 1) connected.add(beyond[0]);
    }
    return ids.filter(id => connected.has(id));
}

/** A wrapped path may span the full flow. In that case keep the first
 * connected pair in view if there is only one immediate neighbour. */
export function focusViewport(pane: Pane, ids: string[], stepId: string, edges: Connection[], bounds: (ids: string[]) => Rect): Viewport | null {
    const group = focusGroup(ids, stepId, edges);
    if (!group.length) return null;
    const view = stepFocusViewport(pane, bounds(group), group.length);
    if (view || group.length < 3) return view;
    const direct = neighbours(ids, stepId, edges);
    return direct.length === 1 ? stepFocusViewport(pane, bounds([stepId, direct[0]]), 2) : null;
}

export function stepFocusViewport(pane: Pane, group: Rect, count: number): Viewport | null {
    if (!group.width || !group.height) return null;
    const minZoom = count === 2 ? 0.68 : 0.8;
    const margin = count === 2 ? 28 : Math.min(28, Math.max(12, (pane.width - group.width * minZoom) / 2));
    const zoom = Math.min(1, (pane.width - 2 * margin) / group.width, (pane.height - 128) / group.height);
    if (zoom < minZoom) return null;
    return {
        x: pane.width / 2 - (group.x + group.width / 2) * zoom,
        y: pane.height / 2 - (group.y + group.height / 2) * zoom,
        zoom,
    };
}
