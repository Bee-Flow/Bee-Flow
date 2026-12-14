/** UTC calendar buckets, followed by rolling-origin model selection. No future row is used to fit a validation point. */
import type { Forecast } from './options.mts';
import { cell, mean, numeric, refuse, rounded, type Row } from './values.mts';

type Method = Exclude<Forecast['method'], 'auto'> | 'last';
const CYCLES = { day: 7, week: 52, month: 12 };
const DAY = 86_400_000;

function badDate(): never {
    refuse('analysis_date', 'Choose a date column containing valid ISO dates or timestamps.');
}

/** Date-only strings and timezone-free database timestamps use UTC, including on non-UTC hosts. */
function asDate(value: unknown): Date {
    if (value instanceof Date && Number.isFinite(value.getTime())) return value;
    if (typeof value !== 'string' || value.length < 10 || value.length > 40) return badDate();
    const day = value.slice(0, 10);
    const date = new Date(day + 'T00:00:00Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return badDate();
    if (value.length === 10) return date;
    if (value[10] !== 'T' && value[10] !== ' ') return badDate();
    const time = value.slice(11);
    const zone = time.endsWith('Z') || time.includes('+') || time.includes('-');
    const stamp = new Date(day + 'T' + time + (zone ? '' : 'Z'));
    return Number.isFinite(stamp.getTime()) ? stamp : badDate();
}

function period(value: unknown, interval: Forecast['interval']): number {
    const date = asDate(value);
    const y = date.getUTCFullYear();
    if (y < 1000 || y > 9996) return badDate();
    const m = date.getUTCMonth();
    if (interval === 'month') return y * 12 + m;
    const day = Date.UTC(y, m, date.getUTCDate()) / DAY;
    // 1970-01-01 was a Thursday. Week 0 starts on the Monday three days earlier.
    return interval === 'week' ? Math.floor((day + 3) / 7) : day;
}

function iso(index: number, interval: Forecast['interval']): string {
    if (interval === 'month') return new Date(Date.UTC(Math.floor(index / 12), index % 12, 1)).toISOString().slice(0, 10);
    return new Date((interval === 'week' ? index * 7 - 3 : index) * DAY).toISOString().slice(0, 10);
}

function series(rows: Row[], opts: Forecast) {
    const groups = new Map<number, number[]>();
    for (const row of rows) {
        const key = period(cell(row, opts.dateField), opts.interval);
        const group = groups.get(key) ?? [];
        group.push(numeric(cell(row, opts.valueField)));
        groups.set(key, group);
    }
    const start = Math.min(...groups.keys());
    const end = Math.max(...groups.keys());
    const filled = end - start + 1 - groups.size;
    if (filled && opts.gaps !== 'zero') refuse('forecast_gaps', 'Periods are missing. Fill the gaps in the table or explicitly count missing periods as zero.');
    if (groups.size < 6) refuse('forecast_short', 'Use at least six observed periods. Choose a shorter interval or add history.');
    if (end - start >= 5000) refuse('forecast_span', 'Choose a larger interval to stay within 5,000 periods.');
    const values: number[] = [];
    for (let t = start; t <= end; t++) {
        const group = groups.get(t);
        const total = group?.reduce((a, b) => a + b, 0) ?? 0;
        values.push(group && opts.aggregation === 'mean' ? total / group.length : total);
    }
    return { start, values, filled };
}

/** Least-squares trend over a bounded recent window, centred for stability. */
function trend(values: number[], origin: number): (ahead: number) => number {
    const window = values.slice(Math.max(0, origin - 36), origin);
    const center = (window.length - 1) / 2;
    const level = mean(window);
    let xy = 0;
    let xx = 0;
    for (const [i, y] of window.entries()) {
        xy += (i - center) * (y - level);
        xx += (i - center) ** 2;
    }
    return (ahead) => level + xy / xx * (center + ahead);
}

function fit(method: Method, values: number[], origin: number, cycle: number): (ahead: number) => number {
    if (method === 'trend') return trend(values, origin);
    if (method === 'seasonal') return (ahead) => values[origin - cycle + ((ahead - 1) % cycle)];
    const level = method === 'level' ? mean(values.slice(Math.max(0, origin - 6), origin)) : values[origin - 1];
    return () => level;
}

function select(values: number[], opts: Forecast) {
    const cycle = CYCLES[opts.interval];
    const count = Math.min(12, Math.floor(values.length / 3));
    const methods: Method[] = ['last', 'level', 'trend'];
    if (values.length >= 2 * cycle) methods.push('seasonal');
    if (opts.method === 'seasonal' && !methods.includes('seasonal')) {
        refuse('forecast_cycle', 'Seasonal forecasts require two cycles of history (14 days, 104 weeks or 24 months).');
    }
    const error = (method: Method) => {
        const deviations: number[] = [];
        for (let i = values.length - count; i < values.length; i++) {
            const estimate = fit(method, values, i, cycle)(1);
            deviations.push(Math.abs(values[i] - estimate));
        }
        return mean(deviations);
    };
    const scores = methods.map((method) => ({ method, mae: error(method) }));
    const best = scores.reduce((a, b) => a.mae <= b.mae ? a : b);
    const chosen = scores.find((s) => s.method === opts.method) ?? best;
    return {
        method: chosen.method, validationCount: count, mae: rounded(chosen.mae), baselineMae: rounded(scores[0].mae),
        next: fit(chosen.method, values, values.length, cycle),
    };
}

export function forecast(rows: Row[], opts: Forecast) {
    const { start, values, filled } = series(rows, opts);
    const { next, ...metrics } = select(values, opts);
    const point = (index: number, value: number) => ({ date: iso(start + index, opts.interval), value: rounded(value) });
    const offset = Math.max(0, values.length - 60);
    return {
        kind: opts.kind, ...metrics, interval: opts.interval, aggregation: opts.aggregation,
        periods: values.length, filled,
        history: values.slice(offset).map((value, i) => point(offset + i, value)),
        rows: Array.from({ length: opts.horizon }, (_, i) => point(values.length + i, next(i + 1))),
    };
}
