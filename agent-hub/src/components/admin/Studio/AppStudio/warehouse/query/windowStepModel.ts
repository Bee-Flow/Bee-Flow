/**
 * A step over rows (server: core/dataEngine/recipeSteps/window.mts) as a draft the form edits, without
 * React: a running total, a rank, the previous value or a share of the total, counted apart per the
 * partition columns, in the order of one column. A step with more than one order column is changed
 * with the assistant (draftOf answers null). The server checks the step and builds the SQL.
 */
import type { RecipeColumn, RecipeStep } from '@/api/studioWarehouseModels';
import { columnNameOf } from '../models/modelTablesModel';

export const WINDOW_FNS = ['running_total', 'rank', 'previous', 'share'] as const;
export type WindowFn = typeof WINDOW_FNS[number];

export interface WindowDraft {
    kind: 'window';
    fn: WindowFn;
    name: string;
    /** The column it adds up, takes the previous value of or takes a share of; unused by a rank. */
    column: string;
    /** The columns whose rows are counted apart. */
    partition: string[];
    /** The column that puts the rows in order; unused by a share. */
    order: string;
    desc: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const usesColumn = (fn: WindowFn): boolean => fn !== 'rank';
const usesOrder = (fn: WindowFn): boolean => fn !== 'share';

export function newWindowDraft(columns: readonly RecipeColumn[]): WindowDraft {
    const number = columns.find((c) => c.type === 'number')?.key ?? '';
    const date = columns.find((c) => c.type === 'date' || c.type === 'datetime')?.key ?? columns[0]?.key ?? '';
    return { kind: 'window', fn: 'running_total', name: '', column: number, partition: [], order: date, desc: false };
}

/** The draft of a window step already there, or null for one the form does not hold. */
export function windowDraftOf(body: unknown): WindowDraft | null {
    if (!isObject(body) || !(WINDOW_FNS as readonly string[]).includes(String(body.fn))) return null;
    const order = Array.isArray(body.order) ? body.order.filter(isObject) : [];
    if (order.length > 1) return null;
    return {
        kind: 'window', fn: body.fn as WindowFn, name: String(body.name ?? ''), column: String(body.column ?? ''),
        partition: Array.isArray(body.partition) ? body.partition.map(String) : [],
        order: String(order[0]?.column ?? ''), desc: order[0]?.desc === true,
    };
}

export function windowStepOf(draft: WindowDraft): RecipeStep {
    return {
        window: {
            fn: draft.fn, name: columnNameOf(draft.name),
            ...(usesColumn(draft.fn) ? { column: draft.column } : {}),
            ...(draft.partition.length ? { partition: draft.partition } : {}),
            ...(usesOrder(draft.fn) ? { order: [{ column: draft.order, ...(draft.desc ? { desc: true } : {}) }] } : {}),
        },
    };
}

export function windowDraftReady(draft: WindowDraft, columns: readonly RecipeColumn[]): boolean {
    const name = columnNameOf(draft.name);
    if (!name || columns.some((c) => c.key === name)) return false;
    if (usesColumn(draft.fn) && !draft.column) return false;
    return !usesOrder(draft.fn) || !!draft.order;
}

/** Which inputs the form shows for a kind. */
export const windowInputs = (fn: WindowFn): { column: boolean; order: boolean } => ({ column: usesColumn(fn), order: usesOrder(fn) });
