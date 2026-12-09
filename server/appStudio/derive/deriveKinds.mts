/**
 * The declarative rule kinds of deriveCompile.mts as functions of one row: regex (with `pick`),
 * keywords, split, map, expr and formula. Each answers the raw value (a formula an object with a
 * value per target); the compiler casts it to the target and counts what does not fit.
 *
 * On a multiselect target regex gives every match of the first pattern that matches, keywords the
 * value of every case that matches, and map with `splitBy` the label of every code.
 */

import { compiledRegex } from '../../shared/expr/regex.mjs';
import { matchAllGroups, matchGroup, matchTest } from '../../shared/expr/regexExtract.mjs';
import { compile as compileExpr, evaluate } from '../../shared/expr/engine.mjs';
import { casterFor } from './deriveCast.mts';
import type { DeriveField, FormulaRule, KeywordsRule, MapRule, Obj, RegexRule, Scalar, SplitRule } from './deriveShape.mts';

type Compiled = ReturnType<typeof compiledRegex>;
export type RowFn = (row: Obj) => unknown;

const numberOf = casterFor({ key: '_n', type: 'number' });

/** A row's value as the text a pattern runs on; null for nothing. */
export function textOf(v: unknown): string | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'string') return v;
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
    return typeof v === 'object' ? null : String(v);
}

const orElse = (v: Scalar | undefined): Scalar | null => (v === undefined ? null : v);

function finiteNumbers(values: string[], range: [number, number] | undefined): number[] {
    const out: number[] = [];
    for (const v of values) {
        const n = numberOf(v);
        if (typeof n === 'number' && (!range || (n >= range[0] && n <= range[1]))) out.push(n);
    }
    return out;
}

/** The picked value out of one pattern's matches, or undefined when they give none. */
function pickOf(values: string[], pick: string, range: [number, number] | undefined): unknown {
    if (pick === 'first' && !range) return values[0];
    if (pick === 'join' && !range) return values.length ? values.join(', ') : undefined;
    if (pick === 'count' && !range) return values.length || undefined;
    const nums = finiteNumbers(values, range);
    if (!nums.length) return undefined;
    if (pick === 'max') return Math.max(...nums);
    if (pick === 'min') return Math.min(...nums);
    if (pick === 'sum') return nums.reduce((a, b) => a + b, 0);
    if (pick === 'count') return nums.length;
    return pick === 'join' ? nums.join(', ') : nums[0];
}

function regexFn(rule: RegexRule, field: DeriveField): RowFn {
    const flags = rule.flags ?? 'i';
    const res: Compiled[] = rule.patterns.map((p) => compiledRegex(p, flags));
    const { from, group, range } = rule;
    const pick = rule.pick || 'first';
    const otherwise = orElse(rule.otherwise);
    // A yes/no target says whether a pattern occurs.
    if (field.type === 'bool') return (row) => { const s = textOf(row[from]); return s === null ? null : res.some((re) => matchTest(re, s)); };
    // A list of choices takes every match of the first pattern that matches.
    if (field.type === 'multiselect') {
        return (row) => {
            const s = textOf(row[from]);
            if (s === null) return null;
            for (const re of res) { const all = matchAllGroups(re, s, group).filter((v) => v !== ''); if (all.length) return all; }
            return otherwise;
        };
    }
    if (pick === 'first' && !range) {
        return (row) => {
            const s = textOf(row[from]);
            if (s === null) return null;
            for (const re of res) { const v = matchGroup(re, s, group); if (v !== null && v !== '') return v; }
            return otherwise;
        };
    }
    return (row) => {
        const s = textOf(row[from]);
        if (s === null) return null;
        for (const re of res) {
            const v = pickOf(matchAllGroups(re, s, group), pick, range);
            if (v !== undefined) return v;
        }
        return otherwise;
    };
}

function keywordsFn(rule: KeywordsRule, field: DeriveField): RowFn {
    const flags = rule.flags ?? 'i';
    const cases = rule.cases.map((c) => ({ value: c.value, res: c.patterns.map((p) => compiledRegex(p, flags)) }));
    const { from } = rule;
    const otherwise = orElse(rule.otherwise);
    // A list of choices takes the value of every case that occurs.
    if (field.type === 'multiselect') {
        return (row) => {
            const s = textOf(row[from]);
            if (s === null) return null;
            const hits = cases.filter((c) => c.res.some((re) => matchTest(re, s))).map((c) => c.value);
            return hits.length ? hits : otherwise;
        };
    }
    return (row) => {
        const s = textOf(row[from]);
        if (s === null) return null;
        for (const c of cases) if (c.res.some((re) => matchTest(re, s))) return c.value;
        return otherwise;
    };
}

function splitFn(rule: SplitRule): RowFn {
    const { from, separator, position } = rule;
    const trim = rule.trim !== false;
    return (row) => {
        const s = textOf(row[from]);
        if (s === null) return null;
        const parts = s.split(separator);
        const piece = parts[position < 0 ? parts.length + position : position];
        if (piece === undefined) return null;
        return trim ? piece.trim() : piece;
    };
}

function mapFn(rule: MapRule, field: DeriveField): RowFn {
    const exact = new Map(Object.entries(rule.values));
    const folded = new Map(Object.entries(rule.values).map(([k, v]) => [k.trim().toLowerCase(), v]));
    const lookup = (code: string): Scalar | undefined => exact.get(code) ?? folded.get(code.toLowerCase());
    const { from, splitBy } = rule;
    const glue = rule.join ?? ', ';
    const otherwise = rule.otherwise;
    if (!splitBy) return (row) => { const s = textOf(row[from]); return s === null ? null : lookup(s.trim()) ?? orElse(otherwise); };
    return (row) => {
        const s = textOf(row[from]);
        if (s === null) return null;
        // A code the table does not know stays as written, unless `otherwise` names a stand-in.
        const parts = s.split(splitBy).map((p) => p.trim()).filter(Boolean).map((p) => lookup(p) ?? otherwise ?? p);
        if (!parts.length) return null;
        // A list of choices keeps the labels apart.
        return field.type === 'multiselect' ? parts : parts.join(glue);
    };
}

export function exprFn(expr: string): { fn: RowFn; refs: string[] } {
    const { ast, refs } = compileExpr(expr);
    return {
        refs,
        // Fields are read by their key; `row.<key>` reaches one whose key is also a function or scope name.
        fn: (row) => { const v = evaluate(ast, { row, ...row }); return v === undefined ? null : v; },
    };
}

/** Different source values a formula rule remembers its answer for, per compiled rule. */
export const FORMULA_MEMO_VALUES = 50_000;

type Memo = { ok: true; v: unknown } | { ok: false; e: unknown };

/**
 * A `formula` rule as a function of one row: the object the formula gives (`value` the text of
 * `from`, or null when it is empty, and `row` the row), or null when it gives nothing. Parsed once.
 * A formula that does not read `row` is worked out once per different source value (at most
 * FORMULA_MEMO_VALUES remembered); a failure is remembered too, and thrown again for that value.
 */
export function formulaFn(rule: FormulaRule): { fn: RowFn; readsRow: boolean } {
    const { ast, refs } = compileExpr(rule.formula);
    const { from } = rule;
    const readsRow = refs.includes('row');
    const once = (value: string | null, row: Obj): unknown => {
        const v = evaluate(ast, readsRow ? { value, row } : { value });
        return v === undefined ? null : v;
    };
    if (readsRow) return { readsRow, fn: (row) => once(textOf(row[from]), row) };
    const memo = new Map<string | null, Memo>();
    const fn: RowFn = (row) => {
        const value = textOf(row[from]);
        let hit = memo.get(value);
        if (!hit) {
            try { hit = { ok: true, v: once(value, row) }; } catch (e) { hit = { ok: false, e }; }
            if (memo.size < FORMULA_MEMO_VALUES) memo.set(value, hit);
        }
        if (!hit.ok) throw hit.e;
        return hit.v;
    };
    return { readsRow, fn };
}

/** The function of one declarative rule (not expr, code or link). */
export function syncFn(rule: RegexRule | KeywordsRule | SplitRule | MapRule, field: DeriveField): RowFn {
    if (rule.kind === 'regex') return regexFn(rule, field);
    if (rule.kind === 'keywords') return keywordsFn(rule, field);
    return rule.kind === 'split' ? splitFn(rule) : mapFn(rule, field);
}
