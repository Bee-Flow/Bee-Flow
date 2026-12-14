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

/** In a short workflow keep the start and its connection in view while
 * editing the first action. On very small panes the selected step wins. */
export function initialPairViewport(pane: Pane, pair: Rect): Viewport | null {
    if (!pair.width || !pair.height) return null;
    const zoom = Math.min(1, (pane.width - 56) / pair.width, (pane.height - 128) / pair.height);
    if (zoom < 0.68) return null;
    return {
        x: pane.width / 2 - (pair.x + pair.width / 2) * zoom,
        y: pane.height / 2 - (pair.y + pair.height / 2) * zoom,
        zoom,
    };
}
