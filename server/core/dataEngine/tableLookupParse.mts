/**
 * Table lookup (./tableLookup.mts), part two: the model's arguments checked against
 * the columns it may use, into a plan (or an error the model can act on).
 */

import { searchTerms } from './dataModel/fulltext.mts';
import {
    DEFAULT_SEARCH_TYPES, FILTER_OPS, MAX_QUERY_FILTERS, MAX_RETURNED_COLUMNS, MAX_SEARCH_FIELDS, SEARCH_FIELD_TYPES,
    ORDERABLE_SYSTEM_COLUMNS, fieldMapOf, hasColumn, isObj, usableColumns, visibleFields,
} from './tableLookupShape.mts';
import type { Clause, Lookup, LookupCaps, LookupField, LookupPlan, LookupTarget, Obj } from './tableLookupShape.mts';
import { columnOrder } from './tableLookupDescribe.mts';
import { parseOp } from './tableLookupOps.mts';

// ── Parsing the model's arguments ───────────────────────────────────

type Parsed<T> = { ok: T } | { error: string };

function clampInt(raw: unknown, dflt: number, max: number): number {
    const n = typeof raw === 'number' ? Math.trunc(raw) : parseInt(String(raw ?? ''), 10);
    if (!Number.isFinite(n) || n <= 0) return dflt;
    return Math.min(n, max);
}

function hasWords(value: unknown): boolean {
    return searchTerms(value).length > 0;
}

/**
 * The names a filter may use: the usable columns, created_at and updated_at, and
 * `<relation>.<column>` for a single relation whose table the caller handed over,
 * on a column the reader may use there.
 */
export type Addressable = { has(name: string): boolean; plain: Set<string>; relations: string[] };

const PERSON_COLUMNS = new Set(['id', 'created_by', 'updated_by', 'org_id', 'deleted_at']);

/** Per relation column of the table: the columns of the table it points at that the reader may use. */
function throughRelations(target: LookupTarget, columns: string[]): Map<string, Set<string>> {
    const fm = fieldMapOf(target.tableMeta);
    const through = new Map<string, Set<string>>();
    for (const name of columns) {
        const f = fm.get(name);
        const rel = target.related && Object.hasOwn(target.related, name) ? target.related[name] : null;
        if (!f || f.type !== 'relation' || !rel || rel.accessFilter.where === '1=0') continue;
        const visible = visibleFields(rel.tableMeta, rel.accessFilter);
        if (!visible) continue;
        const usable = [...visible.values()].filter((g) => hasColumn(g) && !PERSON_COLUMNS.has(String(g.key)));
        through.set(name, new Set(usable.map((g) => String(g.key))));
    }
    return through;
}

export function addressableOf(target: LookupTarget, columns: string[]): Addressable {
    const plain = new Set([...columns, ...ORDERABLE_SYSTEM_COLUMNS]);
    const through = throughRelations(target, columns);
    return {
        plain,
        relations: [...through.keys()],
        has(name: string): boolean {
            if (plain.has(name)) return true;
            const dot = name.indexOf('.');
            if (dot < 1) return false;
            const cols = through.get(name.slice(0, dot));
            return !!cols && cols.has(name.slice(dot + 1));
        },
    };
}

function availableText(addressable: Addressable): string {
    const rel = addressable.relations.length ? `; through a relation: ${addressable.relations.map((r) => `${r}.<column>`).join(', ')}` : '';
    return `${[...addressable.plain].join(', ')}${rel}`;
}

function parseFilters(raw: unknown, addressable: Addressable, label: string): Parsed<Clause[]> {
    if (raw === undefined || raw === null) return { ok: [] };
    if (!Array.isArray(raw)) return { error: `\`${label}\` must be a list of {field, op, value}.` };
    const out: Clause[] = [];
    for (const f of raw) {
        if (!isObj(f)) return { error: 'Every filter is an object {field, op, value}.' };
        if (typeof f.field !== 'string' || !addressable.has(f.field)) {
            return { error: `"${String(f.field)}" is not a column you may filter on here. Available: ${availableText(addressable)}.` };
        }
        if (typeof f.op !== 'string' || !FILTER_OPS.includes(f.op)) {
            return { error: `"${String(f.op)}" is not an operator. Use one of: ${FILTER_OPS.join(', ')}.` };
        }
        if (f.op === 'search') {
            if (f.value !== null && typeof f.value === 'object') return { error: 'A search filter takes words as text.' };
            if (!hasWords(f.value)) return { error: `The search has no words (on "${f.field}"): give the words that must appear.` };
        }
        out.push({ field: f.field, op: f.op, ...(f.value !== undefined ? { value: f.value } : {}) });
    }
    return { ok: out };
}

function parseSort(raw: unknown, sortable: string[]): Parsed<LookupPlan['sort']> {
    if (!isObj(raw)) return { ok: null };
    if (typeof raw.field !== 'string' || !sortable.includes(raw.field)) {
        return { error: `"${String(raw.field)}" is not a column you may sort on here. Available: ${sortable.join(', ')}.` };
    }
    return { ok: { field: raw.field, dir: String(raw.dir || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc' } };
}

function parseFields(raw: unknown, columns: string[], ordered: string[], notes: string[]): Parsed<string[]> {
    if (raw === undefined || raw === null) {
        if (ordered.length > MAX_RETURNED_COLUMNS) {
            notes.push(`Only ${MAX_RETURNED_COLUMNS} columns are returned; name others in fields: ${ordered.slice(MAX_RETURNED_COLUMNS).join(', ')}.`);
        }
        return { ok: ordered.slice(0, MAX_RETURNED_COLUMNS) };
    }
    if (!Array.isArray(raw)) return { error: '`fields` must be a list of column names.' };
    const out: string[] = [];
    for (const k of raw) {
        if (typeof k !== 'string' || !columns.includes(k)) return { error: `"${String(k)}" is not a column of this table you may read. Available: ${columns.join(', ')}.` };
        if (!out.includes(k)) out.push(k);
    }
    return { ok: out.length ? out : ordered.slice(0, MAX_RETURNED_COLUMNS) };
}

/**
 * The columns a search looks in: the named ones, else the word-search ones, else
 * the first text ones. A column a derive rule reads its values out of always
 * comes along: a value the rules did not find is still in its words there.
 */
function parseSearchFields(raw: unknown, columns: string[], fm: Map<string, LookupField>, notes: string[], sources: string[] = []): Parsed<string[]> {
    const typeOf = (k: string) => String(fm.get(k)?.type || '');
    if (raw !== undefined && raw !== null) {
        if (!Array.isArray(raw)) return { error: '`search_fields` must be a list of column names.' };
        const out: string[] = [];
        for (const k of raw) {
            if (typeof k !== 'string' || !columns.includes(k) || !SEARCH_FIELD_TYPES.has(typeOf(k))) {
                return { error: `"${String(k)}" cannot be searched: name text columns of this table.` };
            }
            if (!out.includes(k)) out.push(k);
        }
        if (out.length > MAX_SEARCH_FIELDS) notes.push(`Searched only ${out.slice(0, MAX_SEARCH_FIELDS).join(', ')} (at most ${MAX_SEARCH_FIELDS} columns).`);
        if (out.length) return { ok: out.slice(0, MAX_SEARCH_FIELDS) };
    }
    const indexed = columns.filter((k) => fm.get(k)?.fulltext === true && SEARCH_FIELD_TYPES.has(typeOf(k)));
    const raws = sources.filter((k) => columns.includes(k) && SEARCH_FIELD_TYPES.has(typeOf(k)));
    const candidates = indexed.length
        ? [...indexed, ...raws.filter((k) => !indexed.includes(k))]
        : [...raws, ...columns.filter((k) => DEFAULT_SEARCH_TYPES.has(typeOf(k)) && !raws.includes(k))];
    if (!candidates.length) return { error: 'This table has no text columns to search: use filters on the listed columns instead.' };
    const chosen = candidates.slice(0, MAX_SEARCH_FIELDS);
    if (candidates.length > chosen.length) {
        notes.push(`The search searched only ${chosen.join(', ')}; name other text columns in search_fields to search there.`);
    }
    return { ok: chosen };
}

const isGiven = (v: unknown): boolean => v !== undefined && v !== null;

/** One entry of `lookups`. */
function parseOneLookup(l: unknown, i: number, addressable: Addressable, sharedFilters: number): Parsed<Lookup> {
    if (!isObj(l)) return { error: `lookup ${i + 1} is not an object {search, filters}.` };
    const search = typeof l.search === 'string' ? l.search.trim() : '';
    if (isGiven(l.search) && !hasWords(l.search)) {
        return { error: `The search has no words (in lookup ${i + 1}): give the words that must appear.` };
    }
    const filters = parseFilters(l.filters, addressable, `lookups[${i}].filters`);
    if ('error' in filters) return filters;
    if (!search && !filters.ok.length) return { error: `lookup ${i + 1} has no search and no filters.` };
    if (filters.ok.length + sharedFilters > MAX_QUERY_FILTERS) return { error: `At most ${MAX_QUERY_FILTERS} conditions per query, shared ones included.` };
    return { ok: { search: search || null, terms: searchTerms(search), filters: filters.ok } };
}

function parseLookups(args: Obj, addressable: Addressable, sharedFilters: number, caps: LookupCaps): Parsed<{ lookups: Lookup[]; batch: boolean }> {
    const raw = args.lookups;
    const topSearch = typeof args.search === 'string' ? args.search.trim() : '';
    if (!isGiven(raw)) {
        if (isGiven(args.search) && !hasWords(args.search)) return { error: 'The search has no words: give the words that must appear.' };
        return { ok: { lookups: [{ search: topSearch || null, terms: searchTerms(topSearch), filters: [] }], batch: false } };
    }
    if (!Array.isArray(raw)) return { error: '`lookups` must be a list of {search, filters}.' };
    if (topSearch) return { error: 'With lookups, put the words inside each lookup, not in a top-level search.' };
    if (!raw.length) return { error: '`lookups` is empty.' };
    if (raw.length > caps.maxLookups) return { error: `At most ${caps.maxLookups} lookups per call; split them over several calls.` };
    const lookups: Lookup[] = [];
    for (let i = 0; i < raw.length; i++) {
        const one = parseOneLookup(raw[i], i, addressable, sharedFilters);
        if ('error' in one) return one;
        lookups.push(one.ok);
    }
    return { ok: { lookups, batch: true } };
}

function parseDistinct(raw: unknown, columns: string[], batch: boolean): Parsed<string | null> {
    if (!isGiven(raw) || raw === '') return { ok: null };
    if (typeof raw !== 'string' || !columns.includes(raw) || raw.includes('.')) {
        return { error: `"${String(raw)}" is not a column you may list the values of. Available: ${columns.filter((k) => !k.includes('.')).join(', ')}.` };
    }
    if (batch) return { error: 'distinct works on one query, not with lookups.' };
    return { ok: raw };
}

/** The columns a plan's searches look in; none when no lookup has a word. */
function searchFieldsFor(args: Obj, lookups: Lookup[], target: LookupTarget, columns: string[], notes: string[]): Parsed<string[]> {
    if (!lookups.some((l) => l.terms.length > 0)) return { ok: [] };
    const sources = Object.values(target.derived || {}).map((d) => d.from).filter((k): k is string => typeof k === 'string');
    return parseSearchFields(args.search_fields, columns, fieldMapOf(target.tableMeta), notes, [...new Set(sources)]);
}

/**
 * The model's arguments, checked against the target: `{ plan }` or `{ error }`
 * with a sentence the model can act on. Everything the compiler would accept
 * but the target's columns do not name is refused here, by name.
 */
export function parseLookup(rawArgs: unknown, target: LookupTarget, caps: LookupCaps): { plan: LookupPlan } | { error: string } {
    const args: Obj = isObj(rawArgs) ? rawArgs : {};
    const columns = usableColumns(target);
    if (!columns.length) return { error: 'No column of this table can be read here.' };
    const addressable = addressableOf(target, columns);
    const notes: string[] = [];

    const filters = parseFilters(args.filters, addressable, 'filters');
    if ('error' in filters) return filters;
    if (filters.ok.length > MAX_QUERY_FILTERS) return { error: `At most ${MAX_QUERY_FILTERS} conditions per query.` };
    const sort = parseSort(args.sort, [...columns.filter((k) => !k.includes('.')), ...ORDERABLE_SYSTEM_COLUMNS]);
    if ('error' in sort) return sort;
    const fields = parseFields(args.fields, columns, columnOrder(target, columns), notes);
    if ('error' in fields) return fields;
    const lookups = parseLookups(args, addressable, filters.ok.length, caps);
    if ('error' in lookups) return lookups;
    const searchFields = searchFieldsFor(args, lookups.ok.lookups, target, columns, notes);
    if ('error' in searchFields) return searchFields;
    const distinct = parseDistinct(args.distinct, columns, lookups.ok.batch);
    if ('error' in distinct) return distinct;
    const op = parseOp(args, target, columns, { batch: lookups.ok.batch, distinct: distinct.ok !== null });
    if ('error' in op) return op;

    const limit = lookups.ok.batch
        ? clampInt(args.limit, caps.lookupDefaultLimit, caps.lookupMaxLimit)
        : clampInt(args.limit, caps.defaultLimit, caps.maxLimit);

    return {
        plan: {
            table: target.table,
            columns,
            fields: fields.ok,
            filters: filters.ok,
            match: args.match === 'any' ? 'any' : 'all',
            sort: sort.ok,
            limit,
            searchFields: searchFields.ok,
            lookups: lookups.ok.lookups,
            batch: lookups.ok.batch,
            distinct: distinct.ok,
            op: op.ok,
            notes,
        },
    };
}

/**
 * The filter list of one lookup: the shared filters, its own, and its search.
 * One search column: one `search` leaf with every word. Several: one any-group
 * per word, so every word appears in some column. With `match: 'any'` the
 * filters are ORed among themselves inside one group and the search stays
 * ANDed outside it: a search can never be ORed away.
 */
export function lookupFilters(plan: LookupPlan, lookup: Lookup): { filters: Clause[]; match: 'all' | 'any' } {
    const user = [...plan.filters, ...lookup.filters];
    const search: Clause[] = [];
    if (lookup.terms.length && plan.searchFields.length === 1) {
        search.push({ field: plan.searchFields[0], op: 'search', value: lookup.terms.join(' ') });
    } else if (lookup.terms.length) {
        for (const word of lookup.terms) search.push({ any: plan.searchFields.map((field) => ({ field, op: 'search', value: word })) });
    }
    if (!search.length) return { filters: user, match: plan.match };
    if (plan.match === 'any' && user.length > 1) return { filters: [{ any: user }, ...search], match: 'all' };
    return { filters: [...user, ...search], match: 'all' };
}
