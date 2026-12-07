import { describe, expect, it } from 'vitest';
import { areaPath, barLayout, barPath, linePath, niceTicks, slicePath, valueExtent } from './chartGeometry';

describe('chart geometry', () => {
    it('niceTicks: round steps that cover the range', () => {
        expect(niceTicks(0, 20)).toEqual([0, 5, 10, 15, 20]);
        expect(niceTicks(0, 87)).toEqual([0, 20, 40, 60, 80, 100]);
        expect(niceTicks(-3, 7)).toEqual([-5, 0, 5, 10]);
        expect(niceTicks(5, 5)).toEqual([0, 1, 2, 3, 4, 5]);
        expect(niceTicks(0, 1.2)).toEqual([0, 0.5, 1, 1.5]);
        expect(niceTicks(0, 0)).toEqual([0, 1]);
    });

    it('valueExtent: bars and areas stand on zero, a line far from zero does not', () => {
        const temps = [{ name: 't', values: [12, 18, 15] }];
        expect(valueExtent(temps, 'line', false)).toEqual([12, 18]);
        expect(valueExtent(temps, 'bar', false)).toEqual([0, 18]);
        const two = [{ name: 'a', values: [1, -2] }, { name: 'b', values: [3, -1] }];
        expect(valueExtent(two, 'bar', true)).toEqual([-3, 4]);
    });

    it('barPath: a rounded data end and a square baseline, for bars up and down', () => {
        const up = barPath(10, 20, 100, 40);
        expect(up.startsWith('M10,100 V44 Q10,40 14,40')).toBe(true);
        expect(up.endsWith('V100 Z')).toBe(true);
        const down = barPath(10, 20, 100, 160);
        expect(down.startsWith('M10,100 V156 Q10,160 14,160')).toBe(true);
        expect(barPath(10, 20, 100, 100)).toBe('');
    });

    it('barLayout: a group fills about 60 % of its band, a bar at most 48 px, a small gap between the bars of a group', () => {
        expect(barLayout(100, 2, false)).toEqual({ width: 28, gap: 4, group: 60 });
        expect(barLayout(400, 1, false)).toEqual({ width: 48, gap: 0, group: 48 });
        expect(barLayout(400, 3, false)).toEqual({ width: 48, gap: 4, group: 152 });
        expect(barLayout(30, 2, false)).toEqual({ width: 8, gap: 2, group: 18 });
        // Stacked: one bar per band, whatever the number of series.
        expect(barLayout(50, 4, true)).toEqual({ width: 30, gap: 0, group: 30 });
        expect(barLayout(2, 3, false).width).toBe(1);
    });

    it('linePath breaks at a gap; areaPath closes each run on its floor', () => {
        expect(linePath([[0, 1], [1, 2], null, [3, 4]])).toBe('M0,1 L1,2 M3,4');
        expect(areaPath([[0, 1], [1, 2]], [[0, 10], [1, 10]])).toBe('M0,1 L1,2 L1,10 L0,10 Z');
    });

    it('slicePath: a pie wedge from the centre, a donut ring segment, a whole circle in two halves', () => {
        const ring = { cx: 50, cy: 50, outer: 40, inner: 0 };
        expect(slicePath(ring, 0, Math.PI / 2)).toBe('M50,50 L50,10 A40,40 0 0 1 90,50 Z');
        expect(slicePath({ ...ring, inner: 20 }, 0, Math.PI / 2)).toBe('M50,10 A40,40 0 0 1 90,50 L70,50 A20,20 0 0 0 50,30 Z');
        expect(slicePath(ring, 0, Math.PI * 2).match(/A/g)).toHaveLength(2);
    });
});
