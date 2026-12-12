/**
 * A `measures` binding on screen: { kind:'measures', measures, by?, filters?, params?, sort?, limit?, range?, topN?, pick? },
 * an entry of measures a key or { measure, variant?, share?, ignore?, as? }.
 *
 * The server answers a measure query with { rows, columns, omitted, truncated, cached, asOf }
 * (server/appStudio/measureRead.mts). The fetch layer stores that whole answer under the key
 * below; the resolver hands a component the value it reads (measureValue) and the moment the
 * numbers were computed (measureAsOf), which a stat or a chart shows under its numbers.
 */

import { applyPick, stableStringify } from './resolveBinding.helpers';
import type { DataBinding } from './resolveBinding.types';

/** The server's answer to one measure query. */
interface MeasureAnswer {
    rows: Record<string, unknown>[];
    columns?: unknown[];
    /** Measure keys left out because this viewer may not read them. */
    omitted?: string[];
    truncated?: boolean;
    cached?: boolean;
    /** When the numbers were computed (ISO time): the moment of the cache entry, or now. */
    asOf?: string | null;
    /** The filters of the screen this query could not follow, by name. */
    contextSkipped?: string[];
}

/** The query a measures binding sends, the same on the batch road and in the key. */
export function measureQuery(b: DataBinding) {
    return {
        measures: b.measures ?? undefined,
        by: b.by ?? undefined,
        filters: b.filters ?? undefined,
        params: b.params ?? undefined,
        sort: b.sort ?? undefined,
        limit: b.limit ?? undefined,
        range: b.range ?? undefined,
        topN: b.topN ?? undefined,
        // The filters of the screen this visual follows (reportClauses.ts); the server keeps the ones it can follow.
        context: b.context ?? undefined,
    };
}

/** The cache key of a measures binding (after its formulas are resolved). A range or a top N is part of it only when set, so older keys stay. */
export function measureCacheKey(b: DataBinding): string {
    const q = measureQuery(b);
    return `measures:${stableStringify({
        measures: q.measures ?? null, by: q.by ?? null, filters: q.filters ?? null,
        params: q.params ?? null, sort: q.sort ?? null, limit: q.limit ?? null,
        ...(q.range !== undefined ? { range: q.range } : {}), ...(q.topN !== undefined ? { topN: q.topN } : {}),
        ...(q.context !== undefined ? { context: q.context } : {}),
    })}`;
}

function isMeasureAnswer(v: unknown): v is MeasureAnswer {
    return !!v && typeof v === 'object' && Array.isArray((v as MeasureAnswer).rows);
}

/**
 * The column of the answer one entry of `measures` fills: a key, or `as` of
 * { measure, variant?, share?, as? }; null when the server names it (a variant without `as`).
 */
function entryColumn(entry: unknown): string | null {
    if (typeof entry === 'string') return entry;
    if (!!entry && typeof entry === 'object' && typeof (entry as { as?: unknown }).as === 'string') return (entry as { as: string }).as;
    return null;
}

/** The column of the one number a binding without groups reads: its entry's, else the answer's only measure column. */
function singleColumn(answer: MeasureAnswer, b: DataBinding): string | null {
    const keys = Array.isArray(b.measures) ? b.measures : [];
    const grouped = Array.isArray(b.by) && b.by.length > 0;
    if (grouped || keys.length !== 1) return null;
    const own = entryColumn(keys[0]);
    if (own !== null) return own;
    const measures = (answer.columns || []).filter((c) => !!c && typeof c === 'object' && (c as { kind?: unknown }).kind === 'measure');
    return measures.length === 1 ? String((measures[0] as { key?: unknown }).key) : null;
}

/**
 * The value a component reads from an answer: with `pick`, that one value; one measure and no
 * groups, its number (a stat tile bound to "revenue" shows the total); otherwise the rows, one
 * per group with a column per measure (a chart or a grid).
 */
export function measureValue(answer: unknown, b: DataBinding): unknown {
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
 * The rows with their keys in the answer's column order (the splits, then the measures). A
 * cached answer comes back from storage with its keys in another order, and a grid that lays out
 * its columns from the rows showed them one way on one load and the other way on the next.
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

/**
 * What the answer says about one of its columns: a split (`by`, with the `level` of its periods)
 * or a measure (shown as a `share` or a change in % when `show` says so), and its `name` (the
 * split's field, the measure's name; server measureColumnNames.mts).
 */
export interface MeasureColumnInfo { kind: 'by' | 'measure'; level?: string; name?: string; show?: 'share' | 'changePct'; format?: Record<string, unknown> }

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

/**
 * The columns of an answer by key: a table or grid reads a split's keys as periods, a share or a
 * change in % as a percentage, and names its headers by them (components/periodCell.ts); a chart
 * writes a percentage on its axis and tooltip. Undefined for anything that is no measure answer.
 */
export function measureColumnInfo(answer: unknown): Readonly<Record<string, MeasureColumnInfo>> | undefined {
    if (!isMeasureAnswer(answer)) return undefined;
    if (columnInfos.has(answer)) return columnInfos.get(answer);
    const entries = (answer.columns || []).map(columnInfoOf).filter((e): e is [string, MeasureColumnInfo] => e !== null);
    const info = entries.length ? Object.freeze(Object.fromEntries(entries)) : undefined;
    columnInfos.set(answer, info);
    return info;
}

/** The names of the screen's filters this answer is not narrowed by (empty when it follows them all). */
export function measureContextSkipped(answer: unknown): string[] {
    return isMeasureAnswer(answer) && Array.isArray(answer.contextSkipped) ? answer.contextSkipped.filter((n) => typeof n === 'string' && n !== '') : [];
}

/**
 * The entry of a saved view that reads measures: such a view answers as a measure query does ({ rows,
 * columns, asOf }). Its rows are the value, and its columns, formats and moment come with them, so a
 * chart on it writes its numbers in the person's language and a share or a change as a percentage,
 * like a chart on a measures binding. Any other answer comes back as it was.
 */
export function measuredDatasetEntry<E extends { value: unknown }>(entry: E, b: DataBinding): E & { asOf?: string | null; measureFormat?: Obj; measureColumns?: Readonly<Record<string, MeasureColumnInfo>> } {
    const answer = entry.value;
    if (b.kind !== 'dataset' || !isMeasureAnswer(answer) || !(answer.columns || []).some((c) => isObj(c) && (c.kind === 'measure' || c.kind === 'by'))) return entry;
    const format = measureFormat(answer, b);
    const columns = measureColumnInfo(answer);
    return { ...entry, value: orderedRowsOf(answer), asOf: measureAsOf(answer), ...(format ? { measureFormat: format } : {}), ...(columns ? { measureColumns: columns } : {}) };
}

/** The moment the answer's numbers were computed, or null. */
export function measureAsOf(answer: unknown): string | null {
    return isMeasureAnswer(answer) && typeof answer.asOf === 'string' && answer.asOf ? answer.asOf : null;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The `format` { style, currency?, decimals? } of the one number a component reads (one measure
 * without groups, or `pick` of a measure's column), from the answer's columns. Undefined when the
 * value is not one measure's number or the measure has no format.
 */
export function measureFormat(answer: unknown, b: DataBinding): Obj | undefined {
    if (!isMeasureAnswer(answer)) return undefined;
    const key = isObj(b.pick) ? (typeof b.pick.column === 'string' ? b.pick.column : null) : singleColumn(answer, b);
    if (key === null) return undefined;
    const column = (answer.columns || []).find((c) => isObj(c) && c.key === key && c.kind === 'measure');
    if (!isObj(column)) return undefined;
    // A share, or a change as a fraction: a percentage, whatever the measure's own format.
    if (column.show === 'share' || column.show === 'changePct') return { style: 'percent', decimals: 1 };
    return isObj(column.format) ? column.format : undefined;
}

/**
 * A measure's format as the shared formatter's options: a currency amount (without its own code,
 * the app's currency, else EUR), a fraction written as a percentage, or a number with its decimals.
 */
export function measureFormatOptions(format: unknown, appCurrency?: string): Obj | undefined {
    if (!isObj(format)) return undefined;
    const decimals = typeof format.decimals === 'number' ? { decimals: format.decimals } : {};
    if (format.style === 'currency') return { currency: typeof format.currency === 'string' ? format.currency : (appCurrency || 'EUR'), ...decimals };
    if (format.style === 'percent') return { percentScale: 'fraction', ...decimals };
    return Object.keys(decimals).length ? decimals : undefined;
}
