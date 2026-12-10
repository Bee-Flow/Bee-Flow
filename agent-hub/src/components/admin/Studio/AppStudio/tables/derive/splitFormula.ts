/**
 * The split formula of the "Split a column" wizard, the pure half: the fields a formula fills
 * (the keys of the object it gives), why it cannot run, what it gives on the sample values (worked
 * out here, with the same shared engine the server runs), and the draft it makes: one `formula`
 * rule and a field for every key the table does not have. The server has the last word.
 */
import { parseExpr, tryEvaluate } from '@shared/expr/engine.mjs';

import type { TranslateFn } from '@/hooks/useTranslation';

import { addFieldToTable, tr } from './deriveModel';
import type { DeriveRule } from './deriveModel';
import type { Design } from './designOps';
import type { ModelTable } from '../tablesManagerModel';

/** What a new formula holds before anyone types: the first word of the text. */
export const STARTER_FORMULA = '{ first_word: word(value, 1) }';
/** The types a field a formula fills may get. */
export const FORMULA_TYPES = ['text', 'number', 'bool'] as const;
export type FormulaType = typeof FORMULA_TYPES[number];
/** A field of the formula as the person (or the model) named and typed it. */
export type FormulaSpec = { name?: string; type?: FormulaType };

const KEY_RE = /^[a-z][a-z0-9_]{0,62}$/;

type Node = { kind?: string; keys?: unknown; args?: unknown; name?: string; a?: Node; b?: Node; op?: string };

function resultKeys(node: Node | null | undefined): string[] {
    if (!node || typeof node !== 'object') return [];
    if (node.kind === 'object' && Array.isArray(node.keys)) return node.keys.filter((k): k is string => typeof k === 'string');
    if (node.kind === 'ternary' || (node.kind === 'binop' && node.op === '??')) return [...resultKeys(node.a), ...resultKeys(node.b)];
    return [];
}

function parsed(formula: string): { ast: Node | null; error: string | null } {
    try { return { ast: parseExpr(formula) as Node, error: null }; } catch (e) { return { ast: null, error: e instanceof Error ? e.message : String(e) }; }
}

/** The keys of the object the formula gives (an object, or both sides of `?:` and `??`), each once; none when it does not parse. */
export function formulaKeys(formula: string): string[] {
    const { ast } = parsed(formula);
    return [...new Set(resultKeys(ast))];
}

/** Why the formula cannot be used yet, as one sentence, or null. `from` is the field it reads. */
export function formulaError(formula: string, from: string, t?: TranslateFn): string | null {
    if (!formula.trim()) return tr(t, 'studio_derive.formula_empty', 'Write the formula.');
    const { ast, error } = parsed(formula);
    if (error) return tr(t, 'studio_derive.formula_unreadable', 'The formula cannot be read: {error}', { error });
    const keys = [...new Set(resultKeys(ast))];
    if (!keys.length) return tr(t, 'studio_derive.formula_no_object', 'The formula gives an object with a value per field, like { maker: word(value, 1) }.');
    const bad = keys.find((k) => !KEY_RE.test(k));
    if (bad) return tr(t, 'studio_derive.formula_bad_key', 'Field "{key}": use lowercase letters, digits and _, starting with a letter.', { key: bad });
    if (keys.includes(from)) return tr(t, 'studio_derive.formula_writes_source', 'The formula cannot fill the column it reads.');
    return null;
}

export interface FormulaRow {
    value: string;
    /** The value per key (null when the formula gave nothing for it). */
    out: Record<string, unknown>;
    error: string | null;
}

/** What the formula gives on each sample value (`value` the text, `row` holding just that field). */
export function previewFormula(formula: string, values: string[], from: string, keys: string[]): FormulaRow[] {
    const { ast } = parsed(formula);
    return values.map((value) => {
        if (!ast) return { value, out: {}, error: null };
        const res = tryEvaluate(ast, { value: value === '' ? null : value, row: { [from]: value } });
        const obj = res.value && typeof res.value === 'object' && !Array.isArray(res.value) ? res.value as Record<string, unknown> : null;
        const out = Object.fromEntries(keys.map((k) => [k, obj && Object.hasOwn(obj, k) ? obj[k] ?? null : null]));
        const error = res.error ?? (res.value !== null && res.value !== undefined && !obj ? 'not an object' : null);
        return { value, out, error };
    });
}

/** The type the sample results suggest: numbers are a number, true/false a yes/no, else text. */
export function suggestedType(results: unknown[], byFormula: FormulaType | null = null): FormulaType {
    const found = results.filter((v) => v !== null && v !== undefined && v !== '');
    if (!found.length && byFormula) return byFormula;
    if (found.length && found.every((v) => typeof v === 'number')) return 'number';
    if (found.length && found.every((v) => typeof v === 'boolean')) return 'bool';
    return 'text';
}

/** Functions that always give a number (or nothing). */
const NUMBER_CALLS: readonly string[] = ['unit', 'number'];

type NumericResult = 'number' | 'empty' | 'unknown';

function either(a: NumericResult, b: NumericResult): NumericResult {
    if (a === 'unknown' || b === 'unknown') return 'unknown';
    return a === 'number' || b === 'number' ? 'number' : 'empty';
}

function numericValue(node: Node | undefined): NumericResult {
    if (!node || node.kind === 'null') return 'empty';
    if (node.kind === 'num' || (node.kind === 'call' && NUMBER_CALLS.includes(String(node.name)))) return 'number';
    if (node.kind === 'ternary' || (node.kind === 'binop' && node.op === '??')) return either(numericValue(node.a), numericValue(node.b));
    return 'unknown';
}

function numericField(node: Node | undefined, key: string): NumericResult {
    if (!node || node.kind === 'null') return 'empty';
    if (node.kind === 'object' && Array.isArray(node.keys) && Array.isArray(node.args)) {
        return numericValue((node.args as Node[])[node.keys.lastIndexOf(key)]);
    }
    if (node.kind === 'ternary') return either(numericField(node.a, key), numericField(node.b, key));
    if (node.kind === 'binop' && node.op === '??') {
        if (node.a?.kind === 'object') return numericField(node.a, key);
        return either(numericField(node.a, key), numericField(node.b, key));
    }
    return 'unknown';
}

/**
 * The type the formula itself says per key, where the sample values say nothing: a key whose
 * expression always gives a number (unit(value, "A")) is a number even when no sample value has one.
 */
export function formulaTypes(formula: string): Record<string, FormulaType> {
    const { ast } = parsed(formula);
    if (!ast) return {};
    return Object.fromEntries(resultKeys(ast).filter((key) => numericField(ast, key) === 'number').map((key) => [key, 'number']));
}

const nameOf = (key: string): string => { const words = key.split('_').join(' '); return words.charAt(0).toUpperCase() + words.slice(1); };

export interface FormulaDraft {
    tables: ModelTable[];
    tableId: string;
    from: string;
    formula: string;
    ruleId: string;
    /** Name and type per key, as given; a key without one gets its name from the key and its type from `types`. */
    specs: Record<string, FormulaSpec>;
    /** The type the sample results suggest per key. */
    types: Record<string, FormulaType>;
}

/**
 * The wizard's draft for a formula: the table as it was with a field for every key it lacks, and
 * the one formula rule (no rule while the formula cannot be used).
 */
export function formulaDesign(d: FormulaDraft): Design {
    const keys = formulaError(d.formula, d.from) ? [] : formulaKeys(d.formula);
    let tables = d.tables;
    for (const key of keys) {
        const table = tables.find((tb) => tb.id === d.tableId);
        if ((table?.fields || []).some((f) => f.key === key)) continue;
        const spec = d.specs[key] || {};
        tables = addFieldToTable(tables, d.tableId, { key, name: spec.name || nameOf(key), type: spec.type || d.types[key] || 'text' }).tables;
    }
    const rule: DeriveRule = { id: d.ruleId, kind: 'formula', from: d.from, formula: d.formula, targets: keys };
    return { tables, rules: keys.length ? [rule] : [] };
}
