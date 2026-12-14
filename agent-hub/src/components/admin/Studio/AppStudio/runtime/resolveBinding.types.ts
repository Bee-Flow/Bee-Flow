/** Types of the App Studio binding resolver (resolveBinding.ts). */
import type { MeasureColumnInfo } from './measureBinding';

/** A filter / aggregate-shape value: a literal, or `{ kind: 'formula', expr }` resolved against the scope. */
type FilterValue = FormulaValue | string | number | boolean | null | undefined | (unknown[] & { kind?: undefined; expr?: undefined });

interface FormulaValue {
    kind?: string;
    expr?: unknown;
}

/**
 * The binding shapes the runtime reads (see the list in resolveBinding.ts). Authored data:
 * members are optional and loosely typed, and the resolvers below check each
 * one before use. A binding whose `kind` is none of these resolves to undefined.
 */
export interface StaticBinding {
    kind: 'static';
    value?: unknown;
}

export interface ActionResultBinding {
    kind: 'actionResult';
    actionId: string;
    path?: unknown;
}

interface FormulaBinding {
    kind: 'formula';
    expr?: unknown;
    value?: unknown;
}

export interface DataBinding {
    kind: 'record' | 'records' | 'aggregate' | 'dataset' | 'measures';
    tableId?: string | null;
    /** measures only: the keys of the data model's measures to read. */
    measures?: unknown;
    /** measures only: `[{ path }]` or `[{ date, level }]`, the groups of the answer. */
    by?: unknown;
    /** measures only: `[{ field, op, value }]`, a value may be a formula. */
    filters?: unknown;
    /** measures only: the period read, a relative word ("thisFiscalYear") or `{ from, to }`. */
    range?: unknown;
    /** measures only: `{ n, by, others? }`, the first n groups of the one split. */
    topN?: unknown;
    /** measures only: the filters of the screen this visual follows (reportClauses.ts); added by the runtime, never written in a definition. */
    context?: unknown;
    datasetId?: string | null;
    filter?: unknown;
    /** How the top-level filters join: every one (default) or any one. */
    match?: 'all' | 'any';
    /** A free search over some columns; `value` may be a formula (a search box). Records bindings only. */
    search?: { value?: FilterValue; fields?: string[] };
    sort?: FilterValue;
    /** Up to three `{ field, dir }` entries; replaces `sort` when present. */
    orderBy?: unknown;
    limit?: FilterValue;
    groupBy?: FilterValue;
    aggregates?: FilterValue;
    /** record / records only: `[{ field: <relation field>, pick?, as? }]`, the related row of each record (under `as`, or `<field>_record`). */
    expand?: unknown;
    /** record / records only: the columns to return (next to `id`). */
    fields?: unknown;
    /** Aggregate only: `[{ field: <aggregate alias>, op, value }]`, the groups to keep. */
    groupFilter?: unknown;
    pick?: PickSpec | null;
    path?: unknown;
    /** dataset: values for the parameters the dataset declares; measures: the calc parameters (literals or formulas). */
    params?: unknown;
}

export interface ConnectorBinding {
    kind: 'connector';
    connectorId?: string | null;
    params?: unknown;
}

export type Binding = StaticBinding | ActionResultBinding | FormulaBinding | DataBinding | ConnectorBinding;

/** What `resolveBinding` accepts: a binding object, or a bare primitive that is its own value. */
export type BindingInput = Binding | string | number | boolean | null | undefined;

export interface ResolveResult<V = unknown> {
    value: V | undefined;
    isLoading: boolean;
    error: unknown;
    errorCode: string | null;
    /** A measures binding: when its numbers were computed (ISO time), or null before the first answer. */
    asOf?: string | null;
    /** A measures binding that reads one measure's number: that measure's `format` { style, currency?, decimals? }. */
    measureFormat?: Record<string, unknown>;
    /** A measures binding: what the answer says about each column (its split level, its name, a share or change in %). */
    measureColumns?: Readonly<Record<string, MeasureColumnInfo>>;
    /** A measures binding: the filters of the screen the answer is not narrowed by (it could not follow them), by name. */
    contextSkipped?: string[];
    /** A measures binding: what else the screen filters it by (a click on another chart, a drill-through), as "name: value". */
    filteredBy?: string[];
}

/** `pick`: which row ('last' or the first) and which column of a row-shaped result. */
export interface PickSpec {
    row?: string;
    column?: string | null;
}

/** The expression-scope root the formulas read. */
export type Scope = Record<string, unknown> | null | undefined;

export type ActionMap = Record<string, ActionEntry | undefined>;
export type DataMap = Record<string, DataEntry | undefined>;

export interface Bag {
    actionState: ActionMap;
    dataState: DataMap;
    scope: Scope;
}

/** The second argument as received: a bag, or (v1) a bare actionState. */
export interface BagArg {
    actionState?: ActionMap;
    dataState?: DataMap;
    scope?: Scope;
}

interface ActionEntry {
    status?: string;
    result?: unknown;
    error?: unknown;
}

export interface DataEntry extends ActionEntry {
    errorCode?: string | null;
}
