/** A binding can also be arbitrary JSON from a custom screen. Validate every value we render,
 * including the detail limits, before constructing React children or plotting coordinates. */
type Check<T> = (v: unknown) => v is T;
type Shape = Record<string, Check<unknown>>;
type Value<C> = C extends Check<infer T> ? T : never;
type Checked<S> = { [K in keyof S]: Value<S[K]> };

function object<S extends Shape>(shape: S): Check<Checked<S>> {
    return (v): v is Checked<S> => typeof v === 'object' && v !== null && !Array.isArray(v)
        && Object.entries(shape).every(([key, check]) => Object.hasOwn(v, key) && check((v as Record<string, unknown>)[key]));
}

function list<T>(check: Check<T>, max = 100, min = 0): Check<T[]> {
    return (v): v is T[] => Array.isArray(v) && v.length >= min && v.length <= max && v.every(check);
}

function oneOf<const T extends string>(...values: T[]): Check<T> {
    return (v): v is T => values.some((entry) => entry === v);
}

const text: Check<string> = (v): v is string => typeof v === 'string' && v.length <= 120;
const n: Check<number> = (v): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e100;
const count: Check<number> = (v): v is number => n(v) && Number.isInteger(v) && v >= 0 && v <= 5000;
const flag = (v: unknown): v is boolean => typeof v === 'boolean';
const point = object({
    date: (v): v is string => text(v) && v.length === 10 && Number.isFinite(Date.parse(v + 'T00:00:00Z')),
    value: n,
});
const quality = { mae: n, baselineMae: n };
const forecast = object({
    kind: oneOf('forecast'), inputCount: count, method: oneOf('last', 'level', 'trend', 'seasonal'), ...quality,
    interval: oneOf('day', 'week', 'month'), aggregation: oneOf('sum', 'mean'),
    periods: count, validationCount: count, filled: count, history: list(point, 60, 1), rows: list(point, 36, 1),
});
const prediction = object({
    kind: oneOf('predict'), inputCount: count, trainingCount: count, ...quality,
    features: list(object({ field: text, min: n, max: n, coefficient: n }), 8, 1),
    rows: list(object({ label: text, value: n, outsideRange: flag }), 100, 1),
});
const detection = object({
    kind: oneOf('detect_anomalies'), inputCount: count, threshold: n, count, checked: count, empty: count, small: count, truncated: flag,
    rows: list(object({
        label: text, groupSize: count, group: (v): v is string | null => v === null || text(v), value: n, lower: n, upper: n, median: n,
        direction: oneOf('low', 'high'), method: oneOf('constant', 'iqr', 'mad'),
        score: (v): v is number | null => v === null || n(v),
    })),
});
const plan = { kind: oneOf('optimize'), inputCount: count };
const budget = object({
    ...plan, mode: oneOf('budget'), capacity: n, spent: n, remaining: n, totalValue: n,
    rows: list(object({ label: text, cost: n, value: n }), 250),
});
const assignment = object({
    ...plan, mode: oneOf('assignment'), totalCost: n, unassigned: list(text),
    rows: list(object({ label: text, resource: text, cost: n })),
});
const route = object({
    ...plan, mode: oneOf('route'), totalKm: n, distance: oneOf('great-circle'),
    rows: list(object({ label: text, km: n }), 15, 3),
});

const checks = [forecast, prediction, detection, budget, assignment, route];
export type Result = Value<typeof checks[number]>;
export type Forecast = Value<typeof forecast>;
export type Point = Value<typeof point>;
export function isResult(v: unknown): v is Result {
    return checks.some((check) => check(v));
}
