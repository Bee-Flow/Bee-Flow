/**
 * The shape of a measure in the data model (`model.measures`), and calculations over measures.
 *
 *   base         { id, key, name?, table, agg: { fn, field? | expr?, orderBy?, per? },
 *                  where?, dateField?, grain?, format?, description? }
 *   calculation  { id, key, name?, calc: "revenue * (1 + growth)", params?: [{ name, type: 'number', default }],
 *                  format?, description? }
 *
 * `agg.fn` is an aggregate of the data vocabulary (count, sum, avg, min, max, p50, p90,
 * countDistinct) or a semi-additive one: `last` / `first`, the value of the latest (earliest)
 * row by `orderBy` per key in `per`, summed over the keys. `agg.expr` is a row expression over the
 * fields of the table (exprTree.mts). A calculation names only measure keys, its own parameters
 * and numbers, with + - * /, comparisons, CASE WHEN and coalesce, abs, round, greatest and least;
 * a division by zero is empty. A calculation on a calculation nests at most
 * STUDIO_MEASURE_MAX_CALC_DEPTH levels, and a circle is refused.
 */

import { parseExpr, namesIn, NUMERIC_FUNCTIONS, type ExprNode, type ParseOptions } from '../exprTree.mts';

export type Clause = { field?: unknown; path?: unknown; op?: unknown; value?: unknown };
export type MeasureParam = { name?: unknown; type?: unknown; default?: unknown };
export type Measure = {
    id?: unknown; key?: unknown; name?: unknown; description?: unknown;
    table?: unknown;
    agg?: { fn?: unknown; field?: unknown; expr?: unknown; orderBy?: unknown; per?: unknown; lastPeriod?: unknown } | null;
    where?: unknown; dateField?: unknown; grain?: unknown; format?: unknown;
    /** "then": a changing value of a table of things is read as it was on `dateField` (measureTime.mts). */
    asOf?: unknown;
    calc?: unknown; params?: unknown;
};

/** The semi-additive functions a measure adds to the data vocabulary's aggregates. */
export const SEMI_ADDITIVE_FNS: readonly string[] = Object.freeze(['last', 'first']);

/** A row expression: field names of the measure's table, numbers and the numeric functions. */
export const ROW_EXPR_OPTIONS: ParseOptions = Object.freeze({ functions: NUMERIC_FUNCTIONS, strings: true });
/** A calculation: measure keys, parameter names, numbers and the numeric functions. */
export const CALC_OPTIONS: ParseOptions = Object.freeze({ functions: NUMERIC_FUNCTIONS });

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export function measuresOf(model: unknown): Measure[] {
    return isObject(model) && Array.isArray(model.measures) ? model.measures.filter(isObject) as Measure[] : [];
}

export function isCalc(m: Measure): boolean {
    return typeof m.calc === 'string';
}

export function paramsOf(m: Measure): { name: string; default: number }[] {
    return (Array.isArray(m.params) ? m.params : []).filter(isObject).map((p) => ({
        name: String(p.name),
        default: typeof p.default === 'number' && Number.isFinite(p.default) ? p.default : 0,
    }));
}

/** The parsed calculation of a measure, or null when it has none or it does not parse. */
export function calcTree(m: Measure): ExprNode | null {
    if (!isCalc(m)) return null;
    const r = parseExpr(m.calc, CALC_OPTIONS);
    return r.ok ? r.node : null;
}

/** The measure keys a calculation names (its parameters left out). */
export function calcDeps(m: Measure, measureKeys: ReadonlySet<string>): string[] {
    const tree = calcTree(m);
    if (!tree) return [];
    const params = new Set(paramsOf(m).map((p) => p.name));
    return namesIn(tree).filter((n) => !params.has(n) && measureKeys.has(n));
}

/**
 * How deep each calculation nests (a base measure is 0, a calculation over base measures 1, …),
 * and the keys that sit on a circle. Pure.
 */
export function calcLevels(measures: Measure[]): { levels: Map<string, number>; circular: string[] } {
    const byKey = new Map(measures.filter((m) => typeof m.key === 'string').map((m) => [m.key as string, m]));
    const keys = new Set(byKey.keys());
    const levels = new Map<string, number>();
    const circular = new Set<string>();
    const visiting = new Set<string>();
    const level = (key: string): number => {
        const known = levels.get(key);
        if (known !== undefined) return known;
        const m = byKey.get(key);
        if (!m || !isCalc(m)) { levels.set(key, 0); return 0; }
        // On a circle: counted once, and the circle is reported below.
        if (visiting.has(key)) return 0;
        visiting.add(key);
        let deepest = 0;
        for (const dep of calcDeps(m, keys)) deepest = Math.max(deepest, level(dep));
        visiting.delete(key);
        levels.set(key, deepest + 1);
        return deepest + 1;
    };
    for (const key of keys) level(key);
    // Every key that reaches itself is on a circle.
    for (const key of keys) {
        const seen = new Set<string>();
        const stack = calcDeps(byKey.get(key) as Measure, keys);
        while (stack.length) {
            const next = stack.pop() as string;
            if (next === key) { circular.add(key); break; }
            if (seen.has(next)) continue;
            seen.add(next);
            const m = byKey.get(next);
            if (m) stack.push(...calcDeps(m, keys));
        }
    }
    return { levels, circular: [...circular] };
}

/** The base measures a measure rests on (itself when it is one), following calculations. */
export function baseMeasuresOf(key: string, measures: Measure[]): Set<string> {
    const byKey = new Map(measures.filter((m) => typeof m.key === 'string').map((m) => [m.key as string, m]));
    const keys = new Set(byKey.keys());
    const out = new Set<string>();
    const seen = new Set<string>();
    const walk = (k: string): void => {
        if (seen.has(k)) return;
        seen.add(k);
        const m = byKey.get(k);
        if (!m) return;
        if (!isCalc(m)) { out.add(k); return; }
        for (const dep of calcDeps(m, keys)) walk(dep);
    };
    walk(key);
    return out;
}

/** Every measure a measure needs, calculations included, deepest first (each once). */
export function closureOf(keys: string[], measures: Measure[]): string[] {
    const byKey = new Map(measures.filter((m) => typeof m.key === 'string').map((m) => [m.key as string, m]));
    const all = new Set(byKey.keys());
    const out: string[] = [];
    const seen = new Set<string>();
    const walk = (k: string): void => {
        if (seen.has(k)) return;
        seen.add(k);
        const m = byKey.get(k);
        if (m && isCalc(m)) for (const dep of calcDeps(m, all)) walk(dep);
        out.push(k);
    };
    for (const k of keys) walk(k);
    return out;
}
