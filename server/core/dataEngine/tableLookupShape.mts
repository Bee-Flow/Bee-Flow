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
    computed?: { stored?: boolean } | null; relation?: { many?: boolean } | null;
};
export type LookupTableMeta = { id?: string; key?: string; fields?: LookupField[]; indexes?: unknown; [k: string]: unknown };
export type AccessFilter = { where: string; params: unknown[]; columns?: unknown };
export type Row = Record<string, unknown>;
export type LookupTarget = {
    table: { id: string; name: string };
    tableMeta: LookupTableMeta;
    accessFilter: AccessFilter;
    dialect?: string;
    query: (sql: string, params: unknown[]) => Promise<unknown>;
    columns: string[];
};
export type LookupCaps = {
    defaultLimit: number; maxLimit: number;
    lookupDefaultLimit: number; lookupMaxLimit: number; maxLookups: number;
    maxChars: number; withIds: boolean;
};
export type Lookup = { search: string | null; terms: string[]; filters: Clause[] };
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
    notes: string[];
};
export type LookupEntry = { i: number; rows: Row[]; hasMore?: boolean; total?: number; capped?: boolean };
export type LookupRun = {
    entries: LookupEntry[];
    distinct?: { values: Array<{ value: unknown; count: number }>; more: boolean };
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
/** A total above this is reported as "COUNT_CAP or more". */
export const COUNT_CAP = 1000;
export const DISTINCT_TOP = 30;
/** Characters of one table in a tool description. */
export const MAX_TABLE_LINE_CHARS = 1200;
const MAX_OPTIONS = 12;
const MAX_OPTION_CHARS = 120;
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
function hasColumn(f: LookupField | undefined): boolean {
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
export function usableColumns(target: Pick<LookupTarget, 'tableMeta' | 'accessFilter' | 'columns'>): string[] {
    let visible: LookupTableMeta = target.tableMeta;
    try {
        visible = scopeColumns(target.tableMeta as never, target.accessFilter).tableMeta as LookupTableMeta;
    } catch {
        return [];
    }
    const fm = fieldMapOf(visible);
    const seen = new Set<string>();
    return (Array.isArray(target.columns) ? target.columns : []).filter((k) => {
        if (typeof k !== 'string' || seen.has(k)) return false;
        seen.add(k);
        return hasColumn(fm.get(k));
    });
}

function optionValues(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const out: string[] = [];
    let chars = 0;
    for (const o of raw) {
        const v = isObj(o) ? (o.value ?? o.key ?? o.label) : o;
        if (v === null || v === undefined || typeof v === 'object') continue;
        const s = String(v).slice(0, 40);
        if (!s || out.includes(s)) continue;
        if (out.length >= MAX_OPTIONS || chars + s.length > MAX_OPTION_CHARS) break;
        out.push(s);
        chars += s.length + 1;
    }
    return out;
}

function indexedKeys(tableMeta: LookupTableMeta): Set<string> {
    const out = new Set<string>();
    const indexes = Array.isArray(tableMeta?.indexes) ? tableMeta.indexes : [];
    for (const idx of indexes) {
        const first = isObj(idx) && Array.isArray(idx.fields) ? idx.fields[0] : null;
        if (typeof first === 'string') out.add(first);
    }
    return out;
}

export type ColumnDescription = { key: string; type: string; label?: string; flags: string[]; options?: string[] };

/** The readable columns of a table, as the model is told about them. */
export function describeColumns(tableMeta: LookupTableMeta, columns: string[]): ColumnDescription[] {
    const fm = fieldMapOf(tableMeta);
    const indexes = indexedKeys(tableMeta);
    const out: ColumnDescription[] = [];
    for (const key of Array.isArray(columns) ? columns : []) {
        const f = fm.get(key);
        if (hasColumn(f)) out.push(describeColumn(key, f as LookupField, indexes.has(key)));
    }
    return out;
}

function describeColumn(key: string, field: LookupField, inIndex: boolean): ColumnDescription {
    const type = typeof field.type === 'string' ? field.type : 'text';
    const flags: string[] = [];
    if (field.fulltext === true && SEARCH_FIELD_TYPES.has(type)) flags.push('word search');
    if (field.indexed === true || field.unique === true || inIndex) flags.push('indexed');
    const named = typeof field.label === 'string' ? field.label : field.name;
    const raw = typeof named === 'string' ? named.trim() : '';
    const label = raw && raw !== key ? raw.slice(0, 60) : undefined;
    const options = (type === 'select' || type === 'multiselect') ? optionValues(field.options) : [];
    return { key, type, ...(label ? { label } : {}), flags, ...(options.length ? { options } : {}) };
}

function columnText(c: ColumnDescription): string {
    const label = c.label ? ` "${c.label}"` : '';
    const bits = [c.type, ...c.flags].join(', ');
    const opts = c.options && c.options.length ? `: ${c.options.join('|')}` : '';
    return `${c.key}${label} (${bits}${opts})`;
}

/**
 * One table in a tool description, at most MAX_TABLE_LINE_CHARS: its id and
 * name, then the columns until the budget runs out (`+N more columns`), then
 * the caller's own lines (whose rows it returns).
 */
export function renderTableLine(t: { id: string; name: string; description?: string; columns: ColumnDescription[]; lines?: string[] }): string {
    const head = `- id "${t.id}" — ${t.name}${t.description ? `: ${t.description}` : ''}`.slice(0, 300);
    const tail = (t.lines || []).map((l) => `\n  ${l}`).join('');
    const budget = MAX_TABLE_LINE_CHARS - head.length - tail.length - 30;
    const parts: string[] = [];
    let used = 0;
    for (const c of t.columns) {
        const text = columnText(c);
        if (used + text.length + 2 > budget) break;
        parts.push(text);
        used += text.length + 2;
    }
    const more = t.columns.length - parts.length;
    return `${head}\n  columns: ${parts.join(', ')}${more > 0 ? `, +${more} more columns` : ''}${tail}`;
}

// ── The tool's parameters ───────────────────────────────────────────

/** One JSON schema for both lookup tools. The operators are FILTER_OPS, so a new one appears by itself. */
export function lookupToolParameters(o: { idParam: string; ids: string[]; maxLookups: number; maxLimit: number; lookupMaxLimit: number; idRequired?: boolean; idDescription?: string }): Obj {
    const filterItems = {
        type: 'object',
        properties: {
            field: { type: 'string', description: 'A column of the chosen table.' },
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
        },
        ...(o.idRequired === false ? {} : { required: [o.idParam] }),
    };
}
