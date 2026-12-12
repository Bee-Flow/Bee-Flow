/**
 * Values turned into columns (server: core/dataEngine/recipeSteps/pivot.mts) as a draft the form edits,
 * without React: the columns that make one row, the column whose values become columns, the values it
 * turns into columns (each with the name of its new column; offered from the values the preview shows,
 * at most the server's cap), the column that fills them and how. The step declares its columns, so a
 * value it does not list is left out. The server checks the step and builds the SQL.
 */
import type { RecipeColumn, RecipeStep } from '@/api/studioWarehouseModels';
import { columnNameOf } from '../models/modelTablesModel';

export const PIVOT_FNS = ['sum', 'count', 'min', 'max', 'first'] as const;
export type PivotFn = typeof PIVOT_FNS[number];

/** A value of the column the step splits by: what the preview holds. */
export type PivotValue = string | number | boolean;

export interface PivotDraft {
    kind: 'pivot';
    by: string[];
    column: string;
    value: string;
    fn: PivotFn;
    /** The values that become columns, each with the name of its new column. */
    columns: Array<{ value: PivotValue; name: string }>;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isValue = (v: unknown): v is PivotValue => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

export function newPivotDraft(columns: readonly RecipeColumn[]): PivotDraft {
    const value = columns.find((c) => c.type === 'number')?.key ?? '';
    const column = columns.find((c) => c.type === 'text' && c.key !== value)?.key ?? '';
    const by = columns.find((c) => c.key !== value && c.key !== column)?.key;
    return { kind: 'pivot', by: by ? [by] : [], column, value, fn: value ? 'sum' : 'count', columns: [] };
}

/** The draft of a pivot already there, or null for one the form does not hold. */
export function pivotDraftOf(body: unknown): PivotDraft | null {
    if (!isObject(body) || !(PIVOT_FNS as readonly string[]).includes(String(body.fn)) || !Array.isArray(body.columns)) return null;
    const columns = body.columns.filter(isObject).filter((c) => isValue(c.value)).map((c) => ({ value: c.value as PivotValue, name: String(c.name ?? '') }));
    return { kind: 'pivot', by: Array.isArray(body.by) ? body.by.map(String) : [], column: String(body.column ?? ''), value: String(body.value ?? ''), fn: body.fn as PivotFn, columns };
}

export function pivotStepOf(draft: PivotDraft): RecipeStep {
    return { pivot: { by: draft.by, column: draft.column, value: draft.value, fn: draft.fn, columns: draft.columns.map((c) => ({ value: c.value, name: columnNameOf(c.name) })) } };
}

export function pivotDraftReady(draft: PivotDraft): boolean {
    const names = draft.columns.map((c) => columnNameOf(c.name));
    return draft.by.length > 0 && !!draft.column && !!draft.value && draft.column !== draft.value && !draft.by.includes(draft.column) && !draft.by.includes(draft.value)
        && draft.columns.length > 0 && names.every(Boolean) && new Set(names).size === names.length && names.every((n) => !draft.by.includes(n));
}

/** The name a new column gets for a value: the value in the key grammar ("Q1 2026" becomes q1_2026). */
const nameForValue = (v: PivotValue): string => columnNameOf(String(v)) || 'value';

/** The different values of a column in the rows of the preview, in the order they first show, at most `cap` (0: no cap). */
export function valuesInPreview(rows: ReadonlyArray<Record<string, unknown>>, column: string, cap: number): PivotValue[] {
    const out: PivotValue[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
        const v = row[column];
        if (!isValue(v) || v === '' || seen.has(JSON.stringify(v))) continue;
        seen.add(JSON.stringify(v));
        out.push(v);
        if (cap > 0 && out.length >= cap) break;
    }
    return out;
}

/** A typed value as the column holds it: a number for a number column, yes/no for a yes/no column. */
export function typedValue(text: string, type: string | undefined): PivotValue | null {
    const s = text.trim();
    if (!s) return null;
    if (type === 'number') { const n = Number(s.replace(',', '.')); return Number.isFinite(n) ? n : null; }
    if (type === 'bool') return s === 'true' ? true : s === 'false' ? false : null;
    return s;
}

/** The values with one switched on or off; a value switched on gets the name from its value. */
export function toggleValue(draft: PivotDraft, value: PivotValue, on: boolean): PivotDraft {
    const same = (c: { value: PivotValue }) => JSON.stringify(c.value) === JSON.stringify(value);
    const rest = draft.columns.filter((c) => !same(c));
    return { ...draft, columns: on ? [...rest, { value, name: nameForValue(value) }] : rest };
}
