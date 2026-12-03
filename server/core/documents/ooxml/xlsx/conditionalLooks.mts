/**
 * What the conditional formatting of a sheet does to one cell, for the grid: the parts of a
 * look its matching rules give (font, colours, fill, borders) and the data bar it draws.
 *
 *   const cf = new ConditionalLooks(rules, rangeValues)
 *   cf.at(row, col, value)   { look, bar? } | null
 *
 * Rules apply in priority order: a property set by a higher rule is kept, the others are
 * added; "stop if true" ends the list for that cell. Colour scales, data bars, top/bottom,
 * above average and duplicate/unique read every value of the rule's ranges (`rangeValues`,
 * computed results included), once per rule. Blank cells match only the blank rules.
 */
import { inRange, type CellRange } from './cellRef.mts';
import type { CfRule, DxfLook, Operand, Threshold } from './conditionalRules.mts';
import type { EvalValue } from './formulaEval.mts';

export interface CfResult { look: DxfLook; bar?: { width: number; color: string } }
export type RangeValues = (ranges: readonly CellRange[]) => EvalValue[] | null;

interface Stats { sorted: number[]; mean: number; sd: number; keys: Map<string, number> }

const numberOf = (v: EvalValue | null): number | null => (v && v.kind === 'number' ? v.value : null);
const textOf = (v: EvalValue | null): string => (v === null ? '' : String(v.value));
const keyOf = (v: EvalValue): string => (v.kind === 'string' ? `s:${v.value.toLowerCase()}` : `${v.kind}:${String(v.value)}`);

/** Excel's order: numbers, then text, then booleans; text without regard to case. */
function compare(a: Operand, b: Operand): number {
    const rank = (x: Operand): number => (typeof x === 'number' ? 0 : typeof x === 'string' ? 1 : 2);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    const x = String(a).toLowerCase();
    const y = String(b).toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
}

const SINGLE: Readonly<Record<string, (c: number) => boolean>> = Object.freeze({
    greaterThan: (c) => c > 0, greaterThanOrEqual: (c) => c >= 0, lessThan: (c) => c < 0, lessThanOrEqual: (c) => c <= 0,
    notEqual: (c) => c !== 0, equal: (c) => c === 0,
});

function cellIs(rule: CfRule, v: EvalValue): boolean {
    if (v.kind === 'error') return false;
    const value = v.value as Operand;
    const [a, b] = rule.operands as [Operand, Operand | undefined];
    if (rule.operator === 'between' || rule.operator === 'notBetween') {
        const [lo, hi] = b === undefined || compare(a, b) <= 0 ? [a, b ?? a] : [b, a];
        const inside = compare(value, lo) >= 0 && compare(value, hi) <= 0;
        return rule.operator === 'between' ? inside : !inside;
    }
    const operator = rule.operator && Object.hasOwn(SINGLE, rule.operator) ? rule.operator : 'equal';
    const test = SINGLE[operator] as (c: number) => boolean;
    return test(compare(value, a));
}

const isBlank = (v: EvalValue | null): boolean => v === null || (v.kind === 'string' && v.value.trim() === '');
/** Rules decided by the kind of value alone. */
const KIND_RULES: Readonly<Record<string, (v: EvalValue | null) => boolean>> = Object.freeze({
    containsBlanks: isBlank, notContainsBlanks: (v) => !isBlank(v),
    containsErrors: (v) => v?.kind === 'error', notContainsErrors: (v) => v?.kind !== 'error',
});

function textRule(rule: CfRule, v: EvalValue | null): boolean {
    const text = textOf(v).toLowerCase();
    const wanted = (rule.text ?? '').toLowerCase();
    switch (rule.type) {
        case 'containsText': return text.includes(wanted);
        case 'notContainsText': return !text.includes(wanted);
        case 'beginsWith': return text.startsWith(wanted);
        default: return text.endsWith(wanted);
    }
}

function percentile(sorted: readonly number[], p: number): number {
    if (!sorted.length) return 0;
    const at = (sorted.length - 1) * Math.min(1, Math.max(0, p / 100));
    const lo = Math.floor(at);
    const next = sorted[Math.min(sorted.length - 1, lo + 1)] as number;
    return (sorted[lo] as number) + (next - (sorted[lo] as number)) * (at - lo);
}

function thresholdValue(t: Threshold, s: Stats, fallback: 'min' | 'max'): number {
    const min = s.sorted[0] ?? 0;
    const max = s.sorted[s.sorted.length - 1] ?? 0;
    if (t.type === 'num' && t.val !== null) return t.val;
    if (t.type === 'percent' && t.val !== null) return min + ((max - min) * t.val) / 100;
    if (t.type === 'percentile' && t.val !== null) return percentile(s.sorted, t.val);
    if (t.type === 'min' || t.type === 'max') return t.type === 'min' ? min : max;
    return fallback === 'min' ? min : max;
}

const channel = (hex: string, i: number): number => Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
function mix(a: string, b: string, t: number): string {
    const parts = [0, 1, 2].map((i) => Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * Math.min(1, Math.max(0, t))));
    return `#${parts.map((p) => p.toString(16).padStart(2, '0').toUpperCase()).join('')}`;
}

function scaleColor(rule: CfRule, s: Stats, v: number): string {
    const [c0, c1, c2] = rule.colors as [string, string, string | undefined];
    const lo = thresholdValue(rule.thresholds[0] as Threshold, s, 'min');
    const hi = thresholdValue(rule.thresholds[rule.thresholds.length - 1] as Threshold, s, 'max');
    if (rule.thresholds.length === 2 || c2 === undefined) return v <= lo ? c0 : v >= hi ? c1 : mix(c0, c1, (v - lo) / (hi - lo || 1));
    const mid = thresholdValue(rule.thresholds[1] as Threshold, s, 'min');
    if (v <= lo) return c0;
    if (v >= hi) return c2;
    return v <= mid ? mix(c0, c1, (v - lo) / (mid - lo || 1)) : mix(c1, c2, (v - mid) / (hi - mid || 1));
}

function barWidth(rule: CfRule, s: Stats, v: number): number {
    const lo = thresholdValue(rule.thresholds[0] ?? { type: 'min', val: null }, s, 'min');
    const hi = thresholdValue(rule.thresholds[1] ?? { type: 'max', val: null }, s, 'max');
    const t = hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 1;
    return Math.round((0.1 + 0.8 * t) * 100) / 100;
}

function rankMatch(rule: CfRule, s: Stats, v: number): boolean {
    const n = s.sorted.length;
    if (!n) return false;
    const count = Math.max(1, Math.min(n, rule.percent ? Math.floor((n * (rule.rank ?? 10)) / 100) : (rule.rank ?? 10)));
    return rule.bottom ? v <= (s.sorted[count - 1] as number) : v >= (s.sorted[n - count] as number);
}

function averageMatch(rule: CfRule, s: Stats, v: number): boolean {
    const edge = s.mean + (rule.above ? 1 : -1) * (rule.stdDev ?? 0) * s.sd;
    if (rule.above) return rule.equal ? v >= edge : v > edge;
    return rule.equal ? v <= edge : v < edge;
}

/** `next` added under `out`: what a higher rule set stays. */
function combined(out: CfResult, next: { look?: DxfLook; bar?: CfResult['bar'] }): CfResult {
    const look = next.look;
    const merged: CfResult = { look: out.look };
    if (look) merged.look = { ...look, ...out.look, ...(look.border || out.look.border ? { border: { ...look.border, ...out.look.border } } : {}) };
    const bar = out.bar ?? next.bar;
    if (bar) merged.bar = bar;
    return merged;
}

export class ConditionalLooks {
    readonly #rules: readonly CfRule[];
    readonly #rangeValues: RangeValues;
    readonly #stats = new Map<CfRule, Stats | null>();

    constructor(rules: readonly CfRule[], rangeValues: RangeValues) {
        this.#rules = rules;
        this.#rangeValues = rangeValues;
    }

    get empty(): boolean {
        return this.#rules.length === 0;
    }

    #statsOf(rule: CfRule): Stats | null {
        if (this.#stats.has(rule)) return this.#stats.get(rule) ?? null;
        const values = this.#rangeValues(rule.ranges);
        let stats: Stats | null = null;
        if (values) {
            const sorted = values.map(numberOf).filter((n): n is number => n !== null).sort((a, b) => a - b);
            const mean = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0;
            const sd = sorted.length ? Math.sqrt(sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / sorted.length) : 0;
            const keys = new Map<string, number>();
            for (const v of values) keys.set(keyOf(v), (keys.get(keyOf(v)) ?? 0) + 1);
            stats = { sorted, mean, sd, keys };
        }
        this.#stats.set(rule, stats);
        return stats;
    }

    /** Whether a rule that gives a look matches the value. */
    #matches(rule: CfRule, v: EvalValue | null): boolean {
        if (Object.hasOwn(KIND_RULES, rule.type)) return (KIND_RULES[rule.type] as (x: EvalValue | null) => boolean)(v);
        if (v === null || isBlank(v)) return false;
        if (rule.type === 'cellIs') return cellIs(rule, v);
        if (rule.type === 'duplicateValues' || rule.type === 'uniqueValues') {
            const count = this.#statsOf(rule)?.keys.get(keyOf(v)) ?? 0;
            return rule.type === 'duplicateValues' ? count > 1 : count === 1;
        }
        if (rule.text !== undefined) return textRule(rule, v);
        const n = numberOf(v);
        const s = n === null ? null : this.#statsOf(rule);
        if (n === null || !s) return false;
        return rule.type === 'top10' ? rankMatch(rule, s, n) : averageMatch(rule, s, n);
    }

    /** What one rule gives a cell: a look, a data bar, or nothing. */
    #effect(rule: CfRule, value: EvalValue | null): { look?: DxfLook; bar?: CfResult['bar'] } | null {
        if (rule.type !== 'colorScale' && rule.type !== 'dataBar') return this.#matches(rule, value) ? { look: rule.look } : null;
        const n = numberOf(value);
        const s = n === null ? null : this.#statsOf(rule);
        if (n === null || !s) return null;
        return rule.type === 'colorScale' ? { look: { fill: scaleColor(rule, s, n) } } : { bar: { width: barWidth(rule, s, n), color: rule.colors[0] as string } };
    }

    /** What the rules over this cell give it; null when none applies. */
    at(row: number, col: number, value: EvalValue | null): CfResult | null {
        let out: CfResult | null = null;
        for (const rule of this.#rules) {
            if (!rule.ranges.some((r) => inRange(r, row, col))) continue;
            const effect = this.#effect(rule, value);
            if (!effect) continue;
            out = combined(out ?? { look: {} }, effect);
            if (rule.stopIfTrue) break;
        }
        return out;
    }
}
