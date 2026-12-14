import { describe, expect, it } from 'vitest';
import { addedStepViewport } from './addedStepViewport';

const view = { x: 300, y: 210, zoom: 1 };
const pane = { width: 850, height: 580 };
const step = { x: 320, y: 0, width: 240, height: 72 };

describe('addedStepViewport', () => {
    it('centres the first action and its trigger as soon as both have been measured', () => {
        const pair = { ...step, x: 0, width: 560 };
        expect(addedStepViewport(view, pane, step, pair)).toEqual({ x: 145, y: 254, zoom: 1 });
    });

    it('reveals an off-screen addition and its controls without changing the user zoom or the other axis', () => {
        const next = addedStepViewport({ ...view, zoom: 1.25 }, pane, step);
        expect(next?.zoom).toBe(1.25);
        expect(next?.y).toBe(view.y);
        expect((next?.x ?? 0) + (step.x + step.width) * 1.25).toBeLessThan(pane.width - 48);
    });

    it('brings a wrapped row into view and keeps a visible card still', () => {
        const left = { ...step, x: -180 };
        expect(addedStepViewport(view, pane, left)).toBeNull();
        expect(addedStepViewport(view, pane, { ...left, y: 850 })).toEqual({ ...view, y: -596 });
        expect(addedStepViewport(view, pane, { ...left, x: -800 })?.x).toBeGreaterThan(848);
    });

    it('keeps the new step central if the full pair is wider than the pane', () => {
        const narrow = { width: 280, height: 340 };
        expect(addedStepViewport(view, narrow, step, { ...step, x: 0, width: 560 })?.x).toBe(-300);
        expect(addedStepViewport(view, { width: 0, height: 340 }, step)).toBeNull();
    });
});
