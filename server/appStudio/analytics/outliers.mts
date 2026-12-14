/** Per-group robust screening. A constant reference group has no meaningful z score. */
import type { Detect } from './options.mts';
import { cell, compare, MAX_DETAILS, missing, nameOf, numeric, refuse, rounded, rowLabel, type Row } from './values.mts';

type Point = { label: string; value: number };
const ascending = (a: number, b: number) => a - b;

function quantile(sorted: number[], p: number): number {
    const index = (sorted.length - 1) * p;
    const floor = Math.floor(index);
    return sorted[floor] + (sorted[Math.ceil(index)] - sorted[floor]) * (index - floor);
}

function screen(group: string | null, points: Point[], threshold: number) {
    const values = points.map((p) => p.value).sort(ascending);
    const median = quantile(values, 0.5);
    const mad = quantile(values.map((v) => Math.abs(v - median)).sort(ascending), 0.5);
    const iqr = quantile(values, 0.75) - quantile(values, 0.25);
    const scale = mad ? mad / 0.67448975 : iqr / 1.3489795;
    const method = mad ? 'mad' : iqr ? 'iqr' : 'constant';
    const width = threshold * scale;
    return points.filter(({ value }) => Math.abs(value - median) > width).map(({ label, value }) => ({
        label, group, groupSize: points.length, value, method, median: rounded(median),
        lower: rounded(median - width), upper: rounded(median + width),
        direction: value > median ? 'high' : 'low',
        score: scale ? rounded(Math.abs(value - median) / scale) : null,
    }));
}

export function detect(rows: Row[], opts: Detect) {
    const groups = new Map<string | null, Point[]>();
    let empty = 0;
    for (const [i, row] of rows.entries()) {
        const raw = cell(row, opts.valueField);
        if (missing(raw)) { empty++; continue; }
        const key = opts.groupField ? nameOf(row, opts.groupField) : null;
        const points = groups.get(key) ?? [];
        points.push({ label: rowLabel(row, opts.labelField, i), value: numeric(raw) });
        groups.set(key, points);
    }
    let small = 0;
    const findings = [...groups].flatMap(([group, points]) => {
        if (points.length < 5) { small += points.length; return []; }
        return screen(group, points, opts.threshold);
    });
    const checked = rows.length - empty - small;
    if (!checked) refuse('outlier_short', 'Include at least five numeric values per group, or compare the full table.');
    findings.sort((a, b) => ((b.score ?? Infinity) - (a.score ?? Infinity))
        || Math.abs(b.value - b.median) - Math.abs(a.value - a.median) || compare(a.label, b.label));
    return {
        kind: opts.kind, threshold: opts.threshold, checked, empty, small, count: findings.length,
        truncated: findings.length > MAX_DETAILS, rows: findings.slice(0, MAX_DETAILS),
    };
}
