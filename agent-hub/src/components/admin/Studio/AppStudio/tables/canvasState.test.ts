import { describe, expect, it } from 'vitest';

import { applyCanvasChanges, type CanvasState } from './canvasState';

const START: CanvasState = { positions: { a: { x: 0, y: 0 } }, sizes: {} };

describe('applyCanvasChanges', () => {
    it('keeps the size a dimensions change reports', () => {
        const next = applyCanvasChanges(START, [{ id: 'a', type: 'dimensions', dimensions: { width: 240, height: 150 } }]);
        expect(next.sizes).toEqual({ a: { width: 240, height: 150 } });
        expect(next.positions).toBe(START.positions);
    });

    it('moves a card on a position change', () => {
        const next = applyCanvasChanges(START, [{ id: 'a', type: 'position', position: { x: 10, y: 20 } }]);
        expect(next.positions.a).toEqual({ x: 10, y: 20 });
        expect(next.sizes).toBe(START.sizes);
    });

    it('returns the same object for a select change, so nothing re-renders', () => {
        expect(applyCanvasChanges(START, [{ id: 'a', type: 'select' }])).toBe(START);
    });

    it('returns the same object when the reported size did not change', () => {
        const measured = applyCanvasChanges(START, [{ id: 'a', type: 'dimensions', dimensions: { width: 240, height: 150 } }]);
        expect(applyCanvasChanges(measured, [{ id: 'a', type: 'dimensions', dimensions: { width: 240, height: 150 } }])).toBe(measured);
    });

    it('ignores a position change without a position (the end of a drag)', () => {
        expect(applyCanvasChanges(START, [{ id: 'a', type: 'position' }])).toBe(START);
    });
});
