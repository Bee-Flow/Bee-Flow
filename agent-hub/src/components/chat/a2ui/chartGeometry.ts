/**
 * The geometry of a surface's Chart (./chart.tsx), pure: the value axis with round ticks, the bars with a rounded data
 * end (square at the baseline), the lines and areas, and the slices of a pie. Every shape is SVG path data.
 */

/** A series as the chart draws it: a value per label, null where there is none. */
export interface ChartSeries {
    name: string;
    values: Array<number | null>;
}

/** Round ticks over [min, max], about `count` of them, always including both ends. */
export function niceTicks(min: number, max: number, count = 4): number[] {
    if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
    if (min === max) {
        if (min === 0) return [0, 1];
        return min > 0 ? niceTicks(0, max, count) : niceTicks(min, 0, count);
    }
    const raw = (max - min) / Math.max(1, count);
    const power = 10 ** Math.floor(Math.log10(raw));
    // Steps of 1, 2 or 5 times a power of ten: the one whose tick count comes nearest to `count`.
    const intervals = (s: number) => Math.ceil(max / s) - Math.floor(min / s);
    const step = [1, 2, 5, 10]
        .map(k => k * power)
        .reduce((best, s) => (Math.abs(intervals(s) - count) < Math.abs(intervals(best) - count) ? s : best));
    const start = Math.floor(min / step) * step;
    const end = Math.ceil(max / step) * step;
    const ticks: number[] = [];
    for (let v = start; v <= end + step / 2 && ticks.length < 12; v += step) ticks.push(Number(v.toPrecision(12)));
    return ticks;
}

/** The value range a chart's axis must hold. Bars and areas always stand on zero; a line does when it nears it. */
export function valueExtent(series: readonly ChartSeries[], kind: string, stacked: boolean): [number, number] {
    let min = Infinity;
    let max = -Infinity;
    const count = Math.max(0, ...series.map(s => s.values.length));
    if (stacked) {
        for (let i = 0; i < count; i++) {
            let up = 0;
            let down = 0;
            for (const s of series) {
                const v = s.values[i] ?? 0;
                if (v >= 0) up += v; else down += v;
            }
            min = Math.min(min, down);
            max = Math.max(max, up);
        }
    } else {
        for (const s of series) {
            for (const v of s.values) {
                if (v === null) continue;
                min = Math.min(min, v);
                max = Math.max(max, v);
            }
        }
    }
    if (min === Infinity) return [0, 1];
    const nearZero = min >= 0 ? min <= max * 0.5 : max <= 0 ? max >= min * 0.5 : true;
    if (kind !== 'line' || nearZero) {
        min = Math.min(0, min);
        max = Math.max(0, max);
    }
    return [min, max];
}

/** A linear scale from [d0, d1] to [r0, r1]. */
export function linearScale(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
    const span = d1 - d0 || 1;
    return v => r0 + ((v - d0) / span) * (r1 - r0);
}

const f = (n: number) => Number(n.toFixed(2));

/** The widest a bar gets, and the share of its label's band a group of bars fills. */
const MAX_BAR_WIDTH = 48;
const GROUP_SHARE = 0.6;

/** How the bars of one label share its band: each bar's width, the gap between two bars, the whole group's width. */
export interface BarLayout {
    width: number;
    gap: number;
    group: number;
}

/**
 * The bars of one label: side by side they fill about 60 % of the band with a small gap between them, stacked they are
 * one bar of that width; a bar is never wider than 48 px nor narrower than 1.
 */
export function barLayout(band: number, count: number, stacked: boolean): BarLayout {
    const k = stacked ? 1 : Math.max(1, count);
    const gap = k > 1 ? (band >= 48 ? 4 : 2) : 0;
    const width = Math.max(1, Math.min(MAX_BAR_WIDTH, (band * GROUP_SHARE - gap * (k - 1)) / k));
    return { width, gap, group: width * k + gap * (k - 1) };
}

/**
 * A vertical bar from the baseline `y0` to its data end `y1`, the data end rounded by `radius` (4 px at most, never
 * more than half the bar or its length) and the baseline end square.
 */
export function barPath(x: number, width: number, y0: number, y1: number, radius = 4): string {
    const h = Math.abs(y1 - y0);
    if (h < 0.01 || width <= 0) return '';
    const r = Math.max(0, Math.min(radius, width / 2, h));
    const dir = y1 < y0 ? 1 : -1; // 1: the bar goes up from the baseline
    const end = y1 + dir * r;
    return [
        `M${f(x)},${f(y0)}`,
        `V${f(end)}`,
        `Q${f(x)},${f(y1)} ${f(x + r)},${f(y1)}`,
        `H${f(x + width - r)}`,
        `Q${f(x + width)},${f(y1)} ${f(x + width)},${f(end)}`,
        `V${f(y0)}`,
        'Z',
    ].join(' ');
}

/** A line through the points; a null breaks it into separate runs. */
export function linePath(points: ReadonlyArray<readonly [number, number] | null>): string {
    const parts: string[] = [];
    let pen = false;
    for (const p of points) {
        if (!p) {
            pen = false;
            continue;
        }
        parts.push(`${pen ? 'L' : 'M'}${f(p[0])},${f(p[1])}`);
        pen = true;
    }
    return parts.join(' ');
}

/** The area between a run of top points and the bottom points under them (a baseline, or the series below). */
export function areaPath(top: ReadonlyArray<readonly [number, number] | null>, bottom: ReadonlyArray<readonly [number, number]>): string {
    const runs: Array<Array<[number, number, number]>> = [];
    let run: Array<[number, number, number]> = [];
    top.forEach((p, i) => {
        if (p) {
            run.push([p[0], p[1], bottom[i][1]]);
        } else if (run.length) {
            runs.push(run);
            run = [];
        }
    });
    if (run.length) runs.push(run);
    return runs
        .filter(r => r.length > 1)
        .map(r => {
            const up = r.map(([x, y], i) => `${i ? 'L' : 'M'}${f(x)},${f(y)}`).join(' ');
            const back = [...r].reverse().map(([x, , y]) => `L${f(x)},${f(y)}`).join(' ');
            return `${up} ${back} Z`;
        })
        .join(' ');
}

/** Where a pie sits: its centre, its outer radius, and the hole of a donut (0 for a pie). */
export interface Ring {
    cx: number;
    cy: number;
    outer: number;
    inner: number;
}

/** A slice of a ring from angle a0 to a1 in radians, 0 at twelve o'clock, clockwise. */
export function slicePath(ring: Ring, a0: number, a1: number): string {
    const { cx, cy, outer, inner } = ring;
    const sweep = a1 - a0;
    if (sweep <= 0) return '';
    // A whole circle is two halves: one arc cannot start and end on the same point.
    if (sweep >= Math.PI * 2 - 1e-6) {
        const mid = a0 + Math.PI;
        return `${slicePath(ring, a0, mid)} ${slicePath(ring, mid, a0 + Math.PI * 2)}`;
    }
    const at = (r: number, a: number) => `${f(cx + r * Math.sin(a))},${f(cy - r * Math.cos(a))}`;
    const large = sweep > Math.PI ? 1 : 0;
    if (inner <= 0) return `M${f(cx)},${f(cy)} L${at(outer, a0)} A${f(outer)},${f(outer)} 0 ${large} 1 ${at(outer, a1)} Z`;
    return [
        `M${at(outer, a0)}`,
        `A${f(outer)},${f(outer)} 0 ${large} 1 ${at(outer, a1)}`,
        `L${at(inner, a1)}`,
        `A${f(inner)},${f(inner)} 0 ${large} 0 ${at(inner, a0)}`,
        'Z',
    ].join(' ');
}
