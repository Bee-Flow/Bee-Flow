/**
 * A `measures` binding: { kind:'measures', measures, by?, filters?, params?, sort?, limit?, range?, topN?, pick? },
 * an entry of measures a key or { measure, variant?, share?, ignore?, as? }.
 * Port of agent-hub AppStudio/runtime/measureBinding.ts (resolveBinding.lockstep.test.ts holds
 * the two together). The server answers { rows, columns, omitted, truncated, cached, asOf }; a
 * stat or a chart reads the value below and shows when the numbers were computed.
 */

import { stableStringify } from './paths';

type Binding = Record<string, unknown>;

interface MeasureAnswer {
    rows: Record<string, unknown>[];
    columns?: unknown[];
    asOf?: unknown;
    contextSkipped?: unknown;
}

/** The cache key of a measures binding, after its formulas are resolved. A range or a top N is part of it only when set. */
export function measureCacheKey(b: Binding): string {
    return `measures:${stableStringify({
        measures: b.measures ?? null, by: b.by ?? null, filters: b.filters ?? null,
        params: b.params ?? null, sort: b.sort ?? null, limit: b.limit ?? null,
        ...(b.range !== undefined && b.range !== null ? { range: b.range } : {}), ...(b.topN !== undefined && b.topN !== null ? { topN: b.topN } : {}),
        // The filters of the screen this visual follows (mirror/reportClauses.ts); part of the key only when there are some.
        ...(b.context !== undefined && b.context !== null ? { context: b.context } : {}),
    })}`;
}

/** The batch read of a measures binding: the same parts the web sends. */
export function measureRead(id: string, b: Binding) {
    return { id, kind: 'measures' as const, measures: b.measures, by: b.by, filters: b.filters, params: b.params, sort: b.sort, limit: b.limit, range: b.range, topN: b.topN, context: b.context };
}

function isMeasureAnswer(v: unknown): v is MeasureAnswer {
    return !!v && typeof v === 'object' && Array.isArray((v as MeasureAnswer).rows);
}

/** The column one entry of `measures` fills: a key, or `as`; null when the server names it. */
function entryColumn(entry: unknown): string | null {
    if (typeof entry === 'string') return entry;
    if (!!entry && typeof entry === 'object' && typeof (entry as { as?: unknown }).as === 'string') return (entry as { as: string }).as;
    return null;
}

/** The column of the one number a binding without groups reads: its entry's, else the answer's only measure column. */
function singleColumn(answer: MeasureAnswer, b: Binding): string | null {
    const keys = Array.isArray(b.measures) ? b.measures : [];
    const grouped = Array.isArray(b.by) && b.by.length > 0;
    if (grouped || keys.length !== 1) return null;
    const own = entryColumn(keys[0]);
    if (own !== null) return own;
    const measures = (answer.columns || []).filter((c) => !!c && typeof c === 'object' && (c as { kind?: unknown }).kind === 'measure');
    return measures.length === 1 ? String((measures[0] as { key?: unknown }).key) : null;
}

/**
 * The value a component reads: with `pick`, that one value (applied by the caller); one measure
 * and no groups, its number; otherwise the rows.
 */
export function measureValue(answer: unknown, b: Binding, applyPick: (value: unknown, pick: unknown) => unknown): unknown {
    if (!isMeasureAnswer(answer)) return undefined;
    const rows = answer.rows;
    if (b.pick) return applyPick(rows, b.pick);
    const key = singleColumn(answer, b);
    if (key !== null) {
        const first = rows[0];
        return first && Object.prototype.hasOwnProperty.call(first, key) ? first[key] : null;
    }
    return orderedRowsOf(answer);
}

/** The ordered rows per answer object: a screen resolves its bindings on every render, the answer stays the same object. */
const ordered = new WeakMap<MeasureAnswer, Record<string, unknown>[]>();

function orderedRowsOf(answer: MeasureAnswer): Record<string, unknown>[] {
    const hit = ordered.get(answer);
    if (hit) return hit;
    const rows = inColumnOrder(answer.rows, answer.columns);
    ordered.set(answer, rows);
    return rows;
}

/**
 * The rows with their keys in the answer's column order (the splits, then the measures). A cached
 * answer comes back from storage with its keys in another order; a grid that lays out its columns
 * from the rows would show them one way on one load and the other way on the next.
 */
function inColumnOrder(rows: Record<string, unknown>[], columns: unknown[] | undefined): Record<string, unknown>[] {
    const order = (columns || []).map((c) => (!!c && typeof c === 'object' ? (c as { key?: unknown }).key : null)).filter((k): k is string => typeof k === 'string');
    if (!order.length) return rows;
    return rows.map((row) => {
        const out: Record<string, unknown> = {};
        for (const k of order) if (Object.prototype.hasOwnProperty.call(row, k)) out[k] = row[k];
        for (const k of Object.keys(row)) if (!(k in out)) out[k] = row[k];
        return out;
    });
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * What the answer says about one of its columns: a split (`by`, with the `level` of its periods)
 * or a measure (shown as a `share` or a change in % when `show` says so), and its `name`.
 */
export interface MeasureColumnInfo { kind: 'by' | 'measure'; level?: string; name?: string; show?: 'share' | 'changePct'; format?: Obj }

/** The columns per answer object (a stable object per answer, for a memo's dependencies). */
const columnInfos = new WeakMap<MeasureAnswer, Readonly<Record<string, MeasureColumnInfo>> | undefined>();

function columnInfoOf(c: unknown): [string, MeasureColumnInfo] | null {
    const col = isObj(c) ? c : null;
    if (!col || typeof col.key !== 'string' || (col.kind !== 'by' && col.kind !== 'measure')) return null;
    const show = col.show === 'share' || col.show === 'changePct' ? col.show : undefined;
    return [col.key, {
        kind: col.kind, ...(typeof col.level === 'string' ? { level: col.level } : {}),
        ...(typeof col.name === 'string' && col.name ? { name: col.name } : {}), ...(show ? { show } : {}), ...(isObj(col.format) ? { format: col.format } : {}),
    }];
}

/** The columns of an answer by key; undefined for anything that is no measure answer or names no column. */
export function measureColumnInfo(answer: unknown): Readonly<Record<string, MeasureColumnInfo>> | undefined {
    if (!isMeasureAnswer(answer)) return undefined;
    if (columnInfos.has(answer)) return columnInfos.get(answer);
    const entries = (answer.columns || []).map(columnInfoOf).filter((e): e is [string, MeasureColumnInfo] => e !== null);
    const info = entries.length ? Object.freeze(Object.fromEntries(entries)) : undefined;
    columnInfos.set(answer, info);
    return info;
}

/**
 * The `format` { style, currency?, decimals? } of the one number a component reads (one measure
 * without groups, or `pick` of a measure's column), from the answer's columns. Undefined when the
 * value is not one measure's number or the measure has no format.
 */
export function measureFormat(answer: unknown, b: Binding): Obj | undefined {
    if (!isMeasureAnswer(answer)) return undefined;
    const key = isObj(b.pick) ? (typeof b.pick.column === 'string' ? b.pick.column : null) : singleColumn(answer, b);
    if (key === null) return undefined;
    const column = (answer.columns || []).find((c) => isObj(c) && c.key === key && c.kind === 'measure');
    if (!isObj(column)) return undefined;
    // A share, or a change as a fraction: a percentage, whatever the measure's own format.
    if (column.show === 'share' || column.show === 'changePct') return { style: 'percent', decimals: 1 };
    return isObj(column.format) ? column.format : undefined;
}

/** When the answer's numbers were computed, or null. */
export function measureAsOf(answer: unknown): string | null {
    return isMeasureAnswer(answer) && typeof answer.asOf === 'string' && answer.asOf ? answer.asOf : null;
}

/** The names of the screen's filters this answer is not narrowed by (the visual says it is not filtered by them). */
export function measureContextSkipped(answer: unknown): string[] {
    return isMeasureAnswer(answer) && Array.isArray(answer.contextSkipped) ? answer.contextSkipped.filter((n): n is string => typeof n === 'string' && n !== '') : [];
}
