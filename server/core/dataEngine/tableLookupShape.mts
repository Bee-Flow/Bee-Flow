/**
 * Table lookup (./tableLookup.mts), part one: the shapes, the bounds, the caps, and
 * how a table is described to a model (columns, flags, the tool's parameters).
 */

import { createRequire } from 'node:module';
import { scopeColumns } from './columnRights.mts';
import { envInt } from '../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);

export type Obj = Record<string, unknown>;
export type Clause = Record<string, unknown>;
export type LookupField = {
    key?: string; id?: string; type?: string; label?: string; name?: string;
    fulltext?: boolean; indexed?: boolean; unique?: boolean; options?: unknown;
    description?: unknown; display?: { unit?: unknown; currency?: unknown } | null;
    computed?: { stored?: boolean; type?: string } | null;
    relation?: { many?: boolean; table?: string; displayField?: string } | null;
};
export type LookupTableMeta = { id?: string; key?: string; name?: string; fields?: LookupField[]; indexes?: unknown; [k: string]: unknown };
export type AccessFilter = { where: string; params: unknown[]; columns?: unknown };
export type Row = Record<string, unknown>;
/** A table a lookup reads through: the table and the reader's access predicate on it. */
export type LinkedTable = { tableMeta: LookupTableMeta; accessFilter: AccessFilter; name?: string };
/**
 * The details table of the target (one row per row of the target, through a single unique
 * relation `link` of it): its readable fields are offered as `<prefix>.<field>` columns.
 */
export type DetailsTable = LinkedTable & { prefix: string; link: string };
/** Where a derived field's value comes from (an app table's derive rules). */
export type DerivedInfo = { kind: string; from?: string | null };
/** One column of a table profile. */
export type ProfileColumn = {
    fill: number; filled: number; distinct?: number; min?: unknown; max?: unknown;
    top?: Array<{ value: unknown; count: number }>; complete?: boolean;
};
export type TableProfile = { rows: number; computedAt: string; columns: Record<string, ProfileColumn> };
/** What a target's profile source answers: the profile (or null), and whether it is older than the data. */
export type ProfileAnswer = { profile: TableProfile | null; stale?: boolean; note?: string };
/** What a profile source reads a target through: the reader's access filter and columns at call time. */
export type ProfileView = Pick<LookupTarget, 'tableMeta' | 'accessFilter' | 'dialect' | 'query' | 'columns' | 'details'>;
export type LookupTarget = {
    table: { id: string; name: string };
    tableMeta: LookupTableMeta;
    accessFilter: AccessFilter;
    dialect?: string;
    query: (sql: string, params: unknown[]) => Promise<unknown>;
    columns: string[];
    /** Per relation field of the table: the table it points at (filters `<relation>.<column>`, readable names). */
    related?: Record<string, LinkedTable>;
    details?: DetailsTable | null;
    derived?: Record<string, DerivedInfo>;
    /**
     * The column profile: 'cached' never reads the table, 'describe' may compute one. `view` is
     * the target as the call reads it (its access filter and columns at call time): a caller that
     * narrowed a copy of the target (a grant's own-rows scope) hands in that copy.
     */
    profile?: (mode: 'cached' | 'describe', view: ProfileView) => Promise<ProfileAnswer>;
    /** The schema pg_trgm lives in, or null when the database has none. */
    trigram?: () => Promise<string | null>;
    /**
     * The measures of the data model the table belongs to (an App Studio app table): their keys,
     * and the read of a measure query as the same person (appStudio/measureRead.mts).
     */
    measures?: { keys: string[]; read(query: Obj): Promise<Obj> };
};
export type LookupCaps = {
    defaultLimit: number; maxLimit: number;
    lookupDefaultLimit: number; lookupMaxLimit: number; maxLookups: number;
    maxChars: number; withIds: boolean;
};
export type Lookup = { search: string | null; terms: string[]; filters: Clause[] };
/** A call that asks about the table instead of for rows (tableLookupOps.mts). */
export type LookupOp =
    | { kind: 'describe'; columns: string[] }
    | { kind: 'find_values'; terms: string[]; columns: string[]; named: boolean }
    | { kind: 'aggregate'; fn: string; field: string | null; groupBy: string[] };
export type LookupPlan = {
    table: { id: string; name: string };
    columns: string[];
    fields: string[];
    filters: Clause[];
    match: 'all' | 'any';
    sort: { field: string; dir: 'asc' | 'desc' } | null;
    limit: number;
    searchFields: string[];
    lookups: Lookup[];
    batch: boolean;
    distinct: string | null;
    op: LookupOp | null;
    notes: string[];
};
export type LookupEntry = {
    i: number; rows: Row[]; hasMore?: boolean; total?: number; capped?: boolean;
    /** The count ran past the statement deadline: `total` is what was returned, not the count. */
    countUnknown?: boolean;
    /** The rows came from the same filters with text equality without regard to case. */
    caseInsensitive?: boolean;
    /** No row matched: per filtered column, the stored values that look like what was asked. */
    nearest?: Record<string, Array<{ value: unknown; rows: number }>>;
    /** No row held all search words: each word alone, and the words common in rows with the best ones. */
    words?: WordFeedback;
};
/**
 * The feedback of a word search that found nothing (tableLookupWords.mts): per search
 * word how many rows it finds alone (`rows` null: the count ran past the deadline;
 * `atLeast`: the count stopped at the cap), and per matching word (best first) the
 * words that occur most often in a sample of its rows, with in how many of them.
 */
export type WordFeedback = {
    alone: Array<{ word: string; rows: number | null; atLeast?: boolean }>;
    common: Array<{ word: string; words: Array<{ word: string; rows: number }> }>;
};
export type LookupRun = {
    entries: LookupEntry[];
    distinct?: { values: Array<{ value: unknown; count: number }>; more: boolean };
    /** The answer of an op (describe, find_values, aggregate), already shaped. */
    op?: Obj;
    timeout?: Obj;
    error?: string;
};

export const { FILTER_OPS } = nodeRequire('./dataModel/vocabulary') as { FILTER_OPS: readonly string[] };

// ── Bounds ──────────────────────────────────────────────────────────
export const DEFAULT_ROW_LIMIT = 10;
export const MAX_ROW_LIMIT = 50;
export const LOOKUP_DEFAULT_LIMIT = 3;
export const LOOKUP_MAX_LIMIT = 10;
export const CHAT_MAX_LOOKUPS = 10;
export const STEP_MAX_LOOKUPS = 25;
/** Conditions of one query, the shared ones and a lookup's own together. */
export const MAX_QUERY_FILTERS = 10;
/** Columns one search looks in: 12 words x 3 columns + 10 filters stays under the compiler's 50 clauses. */
export const MAX_SEARCH_FIELDS = 3;
/** Columns a result carries when the model names none. */
export const MAX_RETURNED_COLUMNS = 12;
export const MAX_CELL_CHARS = 300;
/**
 * The count of a lookup stops at TABLE_LOOKUP_COUNT_CAP rows (a total above it is
 * reported as "that many or more"); 0 counts every row. A count that runs past the
 * statement deadline answers what it returned, marked, instead of failing the lookup.
 */
export function countCap(): number {
    const n = envInt('TABLE_LOOKUP_COUNT_CAP', 1_000_000, { min: 0 });
    return n === 0 ? Number.POSITIVE_INFINITY : n;
}
export const DISTINCT_TOP = 30;
/** Terms and columns of one find_values. */
export const MAX_VALUE_TERMS = 5;
export const MAX_VALUE_COLUMNS = 6;
/** Values find_values answers per column, and nearest values per column of an empty answer. */
export const VALUES_PER_COLUMN = 8;
export const NEAREST_PER_COLUMN = 5;
/** What an `aggregate` may fold, and by how many columns it may group. */
export const LOOKUP_AGG_FNS: readonly string[] = Object.freeze(['count', 'sum', 'avg', 'min', 'max', 'countDistinct']);
export const MAX_GROUP_COLUMNS = 2;
/** Characters of one table in a tool description. */
export const MAX_TABLE_LINE_CHARS = 1200;
export const MAX_OPTIONS = 12;
export const MAX_OPTION_CHARS = 120;
const STEP_RESULT_CHARS = 7500;

/** System columns a model may order and filter by: when a row was touched, never by whom. */
export const ORDERABLE_SYSTEM_COLUMNS: readonly string[] = Object.freeze(['created_at', 'updated_at']);
/** Never addressable, whatever a grant says. */
const PERSON_COLUMNS = new Set(['id', 'created_by', 'updated_by', 'org_id', 'deleted_at']);
/** What a search looks in when no column has a word index and the model named none. */
export const DEFAULT_SEARCH_TYPES = new Set(['text', 'richtext', 'select']);
/** What a model may name in `search_fields`. */
export const SEARCH_FIELD_TYPES = new Set(['text', 'richtext']);
/** Field types without a column of their own: nothing to filter on or read back. */
const NO_COLUMN_TYPES = new Set(['lookup', 'rollup']);

export const TIMEOUT_HINT = 'Use fewer, more distinctive words on a word-search column, or filter on an indexed column.';

/** The character budget of one answer: TABLE_LOOKUP_MAX_RESULT_CHARS, 0 = no budget. */
function resultCharsSetting(): number {
    const n = envInt('TABLE_LOOKUP_MAX_RESULT_CHARS', 12000, { min: 0 });
    return n === 0 ? Number.POSITIVE_INFINITY : n;
}

/** Tool calls one AI step may make: TABLE_LOOKUP_MAX_CALLS_PER_STEP, 0 = unlimited. */
export function maxCallsPerStep(): number {
    const n = envInt('TABLE_LOOKUP_MAX_CALLS_PER_STEP', 8, { min: 0 });
    return n === 0 ? Number.POSITIVE_INFINITY : n;
}

/** The caps of `datatable_query` in a chat: row ids for citations. */
export function chatLookupCaps(): LookupCaps {
    return {
        defaultLimit: DEFAULT_ROW_LIMIT, maxLimit: MAX_ROW_LIMIT,
        lookupDefaultLimit: LOOKUP_DEFAULT_LIMIT, lookupMaxLimit: LOOKUP_MAX_LIMIT, maxLookups: CHAT_MAX_LOOKUPS,
        maxChars: resultCharsSetting(), withIds: true,
    };
}

/** The caps of `lookup_table` in an AI step: no ids, and under the step's tool-result cut. */
export function stepLookupCaps(): LookupCaps {
    return {
        defaultLimit: DEFAULT_ROW_LIMIT, maxLimit: MAX_ROW_LIMIT,
        lookupDefaultLimit: LOOKUP_DEFAULT_LIMIT, lookupMaxLimit: LOOKUP_MAX_LIMIT, maxLookups: STEP_MAX_LOOKUPS,
        maxChars: Math.min(resultCharsSetting(), STEP_RESULT_CHARS), withIds: false,
    };
}

// ── Columns ─────────────────────────────────────────────────────────

export const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export function fieldMapOf(tableMeta: LookupTableMeta): Map<string, LookupField> {
    const m = new Map<string, LookupField>();
    for (const f of (Array.isArray(tableMeta?.fields) ? tableMeta.fields : [])) {
        if (f && typeof f.key === 'string') m.set(f.key, f);
    }
    return m;
}

/** A field with a column the compiler can read: no read-time formula, no lookup, rollup or many relation. */
export function hasColumn(f: LookupField | undefined): boolean {
    if (!f || typeof f.key !== 'string' || PERSON_COLUMNS.has(f.key)) return false;
    if (f.type === 'computed') return !!(f.computed && f.computed.stored === true);
    if (NO_COLUMN_TYPES.has(String(f.type))) return false;
    if (f.type === 'relation' && f.relation && f.relation.many === true) return false;
    return true;
}

/**
 * The columns of `columns` the target's reader may really use: declared, with a
 * column, and not hidden from the reader's role (columnRights.mts reads the
 * hidden ones off the access filter).
 */
export function usableColumns(target: Pick<LookupTarget, 'tableMeta' | 'accessFilter' | 'columns'> & { details?: DetailsTable | null }): string[] {
    const fm = visibleFields(target.tableMeta, target.accessFilter);
    if (!fm) return [];
    const viaDetails = target.details ? new Set(detailsFieldKeys(target.details)) : null;
    const prefix = target.details ? `${target.details.prefix}.` : null;
    const seen = new Set<string>();
    return (Array.isArray(target.columns) ? target.columns : []).filter((k) => {
        if (typeof k !== 'string' || seen.has(k)) return false;
        seen.add(k);
        if (prefix && viaDetails && k.startsWith(prefix)) return viaDetails.has(k.slice(prefix.length));
        return hasColumn(fm.get(k));
    });
}

/** The fields of a table its reader's role may read (column rights applied), or null when that cannot be told. */
export function visibleFields(tableMeta: LookupTableMeta, accessFilter: AccessFilter): Map<string, LookupField> | null {
    try {
        return fieldMapOf(scopeColumns(tableMeta as never, accessFilter).tableMeta as LookupTableMeta);
    } catch {
        return null;
    }
}

/** The fields of a details table its reader may read: every field with a column except its link and file fields. */
export function detailsFieldKeys(details: DetailsTable): string[] {
    if (details.accessFilter.where === '1=0') return [];
    const fm = visibleFields(details.tableMeta, details.accessFilter);
    if (!fm) return [];
    return [...fm.values()].filter((f) => hasColumn(f) && f.key !== details.link && f.type !== 'file').map((f) => f.key as string);
}

/** The field behind a column name: a field of the table, or `<prefix>.<field>` of its details table. */
export function columnField(target: Pick<LookupTarget, 'tableMeta' | 'details'>, key: string): LookupField | undefined {
    const d = target.details;
    if (d && key.startsWith(`${d.prefix}.`)) return fieldMapOf(d.tableMeta).get(key.slice(d.prefix.length + 1));
    return fieldMapOf(target.tableMeta).get(key);
}

// ── The tool's parameters ───────────────────────────────────────────

const MEASURES_PARAMETER = Object.freeze({
    type: 'object',
    description: 'Instead of rows: the numbers of the app\'s measures (the table line lists the keys this table offers), '
        + 'the same numbers its screens show: { measures: [keys], by?: [{ path } | { date, level }], filters?: [{ field | path, op, value }], params? }.',
    properties: {
        measures: { type: 'array', items: { type: 'string' } },
        by: { type: 'array', items: { type: 'object' } },
        filters: { type: 'array', items: { type: 'object' } },
        params: { type: 'object' },
    },
    required: ['measures'],
});

/**
 * One JSON schema for both lookup tools. The operators are FILTER_OPS, so a new one appears by
 * itself. `measures` adds the measures option: only for a tool whose targets read measures (an AI
 * step's lookup_table over tables with measures it may read), never for a tool that would ignore it.
 */
export function lookupToolParameters(o: { idParam: string; ids: string[]; maxLookups: number; maxLimit: number; lookupMaxLimit: number; idRequired?: boolean; idDescription?: string; measures?: boolean }): Obj {
    const filterItems = {
        type: 'object',
        properties: {
            field: { type: 'string', description: 'A column of the chosen table, or <relation column>.<column of the table it points at>.' },
            op: { type: 'string', enum: [...FILTER_OPS] },
            value: { description: 'The value to compare against. A list for in/notIn, a [min, max] pair for between, nothing for isNull/isNotNull. For search: words that must all appear in that column.' },
        },
        required: ['field', 'op'],
    };
    return {
        type: 'object',
        properties: {
            [o.idParam]: { type: 'string', enum: [...o.ids], description: o.idDescription || 'Which table to read, from the list above.' },
            search: { type: 'string', description: 'Words that must ALL appear, in any order; each word matches the start of a word (e.g. a brand and a type code). Looks in the word-search columns, else in a few text columns (see searched_fields), or in search_fields.' },
            search_fields: { type: 'array', items: { type: 'string' }, maxItems: MAX_SEARCH_FIELDS, description: 'Text columns to search in instead of the default ones.' },
            filters: { type: 'array', maxItems: MAX_QUERY_FILTERS, description: 'Conditions the rows must meet.', items: filterItems },
            match: { type: 'string', enum: ['all', 'any'], description: 'Rows meet all filters (default) or any of them. The search always applies.' },
            sort: {
                type: 'object', description: 'Order of the rows. Default: newest first.',
                properties: { field: { type: 'string' }, dir: { type: 'string', enum: ['asc', 'desc'] } }, required: ['field'],
            },
            fields: { type: 'array', items: { type: 'string' }, description: 'Only these columns in the result. Ask only what you need.' },
            limit: { type: 'integer', description: `Rows per query: default ${DEFAULT_ROW_LIMIT}, at most ${o.maxLimit}. With lookups: default ${LOOKUP_DEFAULT_LIMIT}, at most ${o.lookupMaxLimit} per lookup.` },
            lookups: {
                type: 'array', maxItems: o.maxLookups,
                description: 'Many items in ONE call: each lookup has its own search and/or filters; table, fields, limit and the top-level filters are shared. Results carry their lookup index.',
                items: {
                    type: 'object',
                    properties: {
                        search: { type: 'string', description: 'Words that must all appear.' },
                        filters: { type: 'array', maxItems: MAX_QUERY_FILTERS, items: filterItems },
                    },
                },
            },
            distinct: { type: 'string', description: 'A column: return its most common values with their counts (under the same search and filters) instead of rows.' },
            describe: {
                description: 'true (or a list of columns): instead of rows, describe the columns: what each holds, how many rows have a value, '
                    + 'the number of different values, the lowest and highest, and the most common values (all of them when there are few).',
            },
            find_values: {
                type: 'object',
                description: 'Before filtering on a text value you are not sure is stored that way: find the stored values that hold or look like these terms, '
                    + 'with their row counts, per column. Give several spellings at once.',
                properties: {
                    terms: { type: 'array', items: { type: 'string' }, maxItems: MAX_VALUE_TERMS },
                    columns: { type: 'array', items: { type: 'string' }, maxItems: MAX_VALUE_COLUMNS, description: 'Text or select columns; default: the likely ones.' },
                },
                required: ['terms'],
            },
            ...(o.measures === true ? { measures: MEASURES_PARAMETER } : {}),
            aggregate: {
                type: 'object',
                description: 'Count or total rows in the database instead of reading them (under the same search and filters): '
                    + 'count, sum, avg, min, max or countDistinct of a column, optionally per value of one or two columns (group_by).',
                properties: {
                    op: { type: 'string', enum: [...LOOKUP_AGG_FNS] },
                    field: { type: 'string', description: 'The column to fold; not needed for count.' },
                    group_by: { type: 'array', items: { type: 'string' }, maxItems: MAX_GROUP_COLUMNS },
                },
                required: ['op'],
            },
        },
        ...(o.idRequired === false ? {} : { required: [o.idParam] }),
    };
}
