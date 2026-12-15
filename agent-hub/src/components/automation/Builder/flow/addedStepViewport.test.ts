import { describe, expect, it } from 'vitest';
import { addedStepViewport, focusGroup, focusViewport, stepFocusViewport } from './addedStepViewport';

const view = { x: 300, y: 210, zoom: 1 };
const pane = { width: 850, height: 580 };
const step = { x: 320, y: 0, width: 240, height: 72 };

describe('addedStepViewport', () => {
    it('keeps the first pair and their connection visible with both sidebars open', () => {
        const pair = { ...step, x: -320, width: 560 };
        const view = stepFocusViewport({ width: 605, height: 760 }, pair, 2);
        expect(view?.zoom).toBeGreaterThan(0.95);
        expect(view && view.x + pair.x * view.zoom).toBeCloseTo(28);
        expect(stepFocusViewport({ width: 300, height: 300 }, pair, 2)).toBeNull();
    });
    it('keeps all three cards readable on a laptop with the second page open', () => {
        const bounds = { ...step, x: -320, width: 880 };
        const fit = stepFocusViewport({ width: 734, height: 665 }, bounds, 3);
        expect(fit?.zoom).toBeCloseTo(0.8);
        expect(fit && fit.x + bounds.x * fit.zoom).toBeCloseTo(15);
        expect(stepFocusViewport({ width: 615, height: 665 }, bounds, 3)).toBeNull();
        expect(stepFocusViewport(pane, { ...bounds, height: 900 }, 3)).toBeNull();
    });

    it('includes only measured neighbours in a long flow and falls back for a wide fork', () => {
        const ids = ['a', 'b', 'c', 'd'];
        const edges = [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'c', target: 'd' }];
        expect(focusGroup(ids, 'b', edges)).toEqual(['a', 'b', 'c']);
        expect(focusGroup(ids, 'a', edges)).toEqual(['a', 'b', 'c']);
        expect(focusGroup(ids, 'd', edges)).toEqual(['b', 'c', 'd']);
        expect(focusGroup(ids, 'a', [...edges, { source: 'b', target: 'd' }])).toEqual(['a', 'b']);
        expect(focusGroup(['a', 'b', 'd', 'f'], 'a', edges)).toEqual(['a', 'b']);
        expect(focusGroup(ids, 'e', edges)).toEqual([]);
        expect(focusGroup(ids, 'b', [...edges, { source: 'b', target: 'd' }])).toEqual([]);
        expect(focusGroup(ids.slice(0, 3), 'b', [])).toEqual(['a', 'b', 'c']);
    });

    it('falls back to the adjacent pair if a third step would make the labels too small', () => {
        const ids = ['a', 'b', 'c', 'd'];
        const edges = [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }];
        const bounds = (group: string[]) => ({ ...step, x: 0, width: group.length === 3 ? 880 : 560 });
        const narrow = { width: 615, height: 665 };
        expect(focusViewport(narrow, ids, 'a', edges, bounds)?.zoom).toBeCloseTo(1);
        expect(focusViewport(narrow, ids, 'b', edges, bounds)).toBeNull();
        expect(focusViewport(narrow, ids, 'd', edges, bounds)).toBeNull();
        expect(focusViewport(pane, ids, 'a', edges, bounds)?.zoom).toBeGreaterThan(0.8);
    });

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
