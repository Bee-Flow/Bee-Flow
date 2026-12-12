/**
 * The steps a person adds or changes, without React: each kind of step as a small draft the form
 * edits (`StepDraft`), the step the recipe language spells from it (`stepOf`), the draft of a step
 * that is already there (`draftOf`, null for a step too rich for the form: it is changed with the
 * assistant) and whether a draft is complete. Everything a person types stays data: the server
 * checks it with the kind's own check, and builds the SQL. The steps on columns and shape are
 * columnStepModel.ts, a step over rows windowStepModel.ts, values turned into columns pivotStepModel.ts.
 * The menu shows the kinds in six groups (STEP_GROUPS) before it shows the steps.
 */
import type { RecipeColumn, RecipeStep } from '@/api/studioWarehouseModels';
import { columnNameOf, filterStep, opWithoutValue, partsOf, splitAggregate } from '../models/modelTablesModel';
import { COLUMN_STEP_KINDS, columnDraftOf, columnDraftReady, columnStepOf, newColumnDraft, type ColumnStepDraft, type ColumnStepKind } from './columnStepModel';
import { newPivotDraft, pivotDraftOf, pivotDraftReady, pivotStepOf, type PivotDraft } from './pivotStepModel';
import { newWindowDraft, windowDraftOf, windowDraftReady, windowStepOf, type WindowDraft } from './windowStepModel';

/** The kinds of step a person adds, in the order of the list of choices. */
export const STEP_CHOICES = ['filter', 'derive', 'join', 'group', 'union', 'dedupe', 'keep', 'rename', 'retype', 'conditional', 'unpivot', 'pivot', 'sort', 'window'] as const;
export type StepChoice = typeof STEP_CHOICES[number];

/**
 * The six groups of the menu, each with its kinds of step in order. The model group holds what makes a
 * model of the table (split into its own table, keep history, a picture in time): those have their own
 * places on the screen, so the group leads there instead of to a step form.
 */
export const STEP_GROUPS = [
    { id: 'rows', steps: ['filter', 'dedupe', 'sort'] },
    { id: 'columns', steps: ['keep', 'rename', 'retype', 'derive', 'conditional'] },
    { id: 'combine', steps: ['join', 'union'] },
    { id: 'reshape', steps: ['group', 'unpivot', 'pivot'] },
    { id: 'over_rows', steps: ['window'] },
    { id: 'model', steps: [] },
] as const satisfies ReadonlyArray<{ id: string; steps: readonly StepChoice[] }>;
export type StepGroupId = typeof STEP_GROUPS[number]['id'];

/** The aggregate functions of a group step. */
export const GROUP_FUNCTIONS = ['sum', 'avg', 'min', 'max', 'count', 'countDistinct'] as const;
export const JOIN_CARDINALITIES = ['n:1', '1:1'] as const;
/** The four answers to "which rows do you want to keep?" of a merge (the first is the default). */
export const JOIN_ROWS = ['all', 'matched', 'unmatched', 'both'] as const;

export interface Clause { field: string; op: string; value: string }
export interface Aggregate { name: string; fn: string; column: string }

export type StepDraft =
    | { kind: 'filter'; match: 'all' | 'any'; clauses: Clause[] }
    | { kind: 'derive'; items: Array<{ name: string; formula: string }> }
    | { kind: 'join'; table: string; on: Array<[string, string]>; cardinality: string; fields: string[] | null; rows?: string }
    | { kind: 'group'; by: string[]; aggregates: Aggregate[] }
    | { kind: 'union'; table: string }
    | { kind: 'dedupe'; by: string[]; latest: string }
    | ColumnStepDraft
    | WindowDraft
    | PivotDraft;

export interface RawTableInfo { id: string; name: string; fields: Array<{ key: string; name: string; type: string }> }

const isColumnKind = (kind: string): kind is ColumnStepKind => (COLUMN_STEP_KINDS as readonly string[]).includes(kind);

/** A first draft of a new step of this kind, over the columns there are. */
export function newDraft(kind: StepChoice, columns: readonly RecipeColumn[], raws: readonly RawTableInfo[]): StepDraft {
    const first = columns[0]?.key ?? '';
    const other = raws[0]?.id ?? '';
    switch (kind) {
        case 'filter': return { kind, match: 'all', clauses: [{ field: first, op: 'eq', value: '' }] };
        case 'derive': return { kind, items: [{ name: '', formula: '' }] };
        case 'join': return { kind, table: other, on: [[first, '']], cardinality: 'n:1', fields: null };
        case 'group': return { kind, by: first ? [first] : [], aggregates: [{ name: '', fn: 'count', column: '' }] };
        case 'union': return { kind, table: other };
        case 'dedupe': return { kind, by: first ? [first] : [], latest: columns[1]?.key ?? first };
        default: return otherNewDraft(kind, columns);
    }
}

/** A new step over rows (windowStepModel.ts), values to columns (pivotStepModel.ts) or on columns (columnStepModel.ts). */
function otherNewDraft(kind: 'window' | 'pivot' | ColumnStepKind, columns: readonly RecipeColumn[]): StepDraft {
    if (kind === 'pivot') return newPivotDraft(columns);
    return kind === 'window' ? newWindowDraft(columns) : newColumnDraft(kind, columns);
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function filterDraft(body: Record<string, unknown>): StepDraft | null {
    const filters = Array.isArray(body.filters) ? body.filters : [];
    if (!filters.length || !filters.every((c) => isObject(c) && typeof c.field === 'string' && typeof c.op === 'string' && !('any' in c) && !('all' in c) && !('not' in c))) return null;
    const clauses = (filters as Array<Record<string, unknown>>).map((c) => ({ field: String(c.field), op: String(c.op), value: c.value === undefined ? '' : String(c.value) }));
    return { kind: 'filter', match: body.match === 'any' ? 'any' : 'all', clauses };
}

function groupDraft(body: Record<string, unknown>): StepDraft {
    const aggregates = Object.entries(isObject(body.aggregates) ? body.aggregates : {}).map(([name, text]) => ({ name, ...splitAggregate(String(text)) }));
    return { kind: 'group', by: texts(body.by), aggregates };
}

function joinDraft(body: Record<string, unknown>): StepDraft {
    const on = (Array.isArray(body.on) ? body.on : []).map((p) => [String((p as unknown[])[0] ?? ''), String((p as unknown[])[1] ?? '')] as [string, string]);
    return { kind: 'join', table: String(body.table ?? ''), on, cardinality: String(body.cardinality ?? 'n:1'), fields: Array.isArray(body.fields) ? texts(body.fields) : null, ...(body.rows === undefined ? {} : { rows: String(body.rows) }) };
}

/** The draft of a step already in the recipe, or null for a kind or a shape the form does not hold. */
export function draftOf(step: RecipeStep): StepDraft | null {
    const { kind, body } = partsOf(step);
    if (isColumnKind(kind)) return columnDraftOf(kind, body);
    if (kind === 'window') return windowDraftOf(body);
    if (kind === 'pivot') return pivotDraftOf(body);
    if (!isObject(body)) return null;
    if (kind === 'filter') return filterDraft(body);
    if (kind === 'derive') return { kind, items: Object.entries(body).map(([name, formula]) => ({ name, formula: String(formula) })) };
    if (kind === 'join') return joinDraft(body);
    if (kind === 'group') return groupDraft(body);
    if (kind === 'union') return { kind, table: String(body.table ?? '') };
    if (kind === 'dedupe') return { kind, by: texts(body.by), latest: String(body.latest ?? '') };
    return null;
}

/** The step of a draft, as the recipe language spells it. */
export function stepOf(draft: StepDraft, columns: readonly RecipeColumn[]): RecipeStep {
    switch (draft.kind) {
        case 'filter': {
            const filters = draft.clauses.map((c) => filterStep(c.field, c.op, c.value, columns.find((x) => x.key === c.field)?.type === 'number') as { filter: { filters: unknown[] } }).map((s) => s.filter.filters[0]);
            return { filter: { ...(draft.match === 'any' ? { match: 'any' } : {}), filters } };
        }
        case 'derive': return { derive: Object.fromEntries(draft.items.map((i) => [columnNameOf(i.name), i.formula.trim()])) };
        case 'join': return { join: { table: draft.table, on: draft.on, cardinality: draft.cardinality, ...(draft.fields ? { fields: draft.fields } : {}), ...(draft.rows && draft.rows !== 'all' ? { rows: draft.rows } : {}) } };
        case 'group': return { group: { by: draft.by, aggregates: Object.fromEntries(draft.aggregates.map((a) => [columnNameOf(a.name), a.fn === 'count' && !a.column ? 'count()' : `${a.fn}(${a.column})`])) } };
        case 'union': return { union: { table: draft.table } };
        case 'dedupe': return { dedupe: { by: draft.by, latest: draft.latest } };
        case 'window': return windowStepOf(draft);
        case 'pivot': return pivotStepOf(draft);
        default: return columnStepOf(draft, columns);
    }
}

/** Whether a draft says enough to be added: the server's check says the rest, in words. */
export function draftReady(draft: StepDraft, columns: readonly RecipeColumn[]): boolean {
    switch (draft.kind) {
        case 'filter': return draft.clauses.length > 0 && draft.clauses.every((c) => c.field && c.op && (opWithoutValue(c.op) || c.value.trim() !== ''));
        case 'derive': return deriveReady(draft.items, columns);
        case 'join': return !!draft.table && draft.on.length > 0 && draft.on.every(([a, b]) => a && b) && (draft.fields === null || draft.fields.length > 0);
        case 'group': return draft.by.length > 0 && draft.aggregates.every((a) => a.fn === 'count' || a.column) && distinct(draft.aggregates.map((a) => columnNameOf(a.name)));
        case 'union': return !!draft.table;
        case 'dedupe': return draft.by.length > 0 && !!draft.latest;
        default: return otherReady(draft, columns);
    }
}

function otherReady(draft: WindowDraft | PivotDraft | ColumnStepDraft, columns: readonly RecipeColumn[]): boolean {
    if (draft.kind === 'pivot') return pivotDraftReady(draft);
    return draft.kind === 'window' ? windowDraftReady(draft, columns) : columnDraftReady(draft);
}

const distinct = (list: string[]): boolean => new Set(list).size === list.length && list.every(Boolean);

function deriveReady(items: Array<{ name: string; formula: string }>, columns: readonly RecipeColumn[]): boolean {
    const keys = items.map((i) => columnNameOf(i.name));
    return items.length > 0 && distinct(keys) && items.every((i) => i.formula.trim()) && keys.every((k) => !columns.some((c) => c.key === k));
}
