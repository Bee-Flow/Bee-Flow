/**
 * TABLE LOOKUP: one way for a model to look something up in a table, also a
 * table of a few hundred thousand rows, without reading the table.
 *
 * Two tools use it: `datatable_query` in a chat agent or an agent-backed
 * automation step (core/tools/datatableTools.js, organisation datatables and
 * App Studio app tables) and `lookup_table` in an App Studio AI step
 * (appStudio/actionExecutor/aiTableLookup.mts). This module knows about neither.
 * A caller hands it a TARGET, already decided for the person asking:
 *
 *   { table: { id, name }, tableMeta, accessFilter, dialect, query(sql, params), columns }
 *
 * `accessFilter` is the row rule of the person the read is for and `columns` the
 * field keys that person (and the grant) may read. Nothing here widens either:
 * every read goes through the query compiler with that access filter, and a
 * field outside `columns` cannot be filtered, sorted, searched or returned.
 *
 * What a model gets:
 *   describeColumns / renderTableLine   the table in a few lines: columns, which
 *                                       ones take a word search or are indexed,
 *                                       select options. No row count: that costs a
 *                                       COUNT per table per turn; the first
 *                                       lookup's `total` gives it.
 *   lookupToolParameters                one JSON schema for both tools; the
 *                                       operators are FILTER_OPS.
 *   parseLookup                         the model's arguments checked against the
 *                                       columns: { plan } or { error }.
 *   runLookup + lookupResult (lookup)   the reads and the answer, cut to size.
 *
 * SEARCH. `search` is words, all required, each matching the start of a word
 * (dataModel/fulltext.mts searchTerms). It becomes the `search` filter operator:
 * through the full-text index of a field with `fulltext: true`, otherwise a
 * LIKE per word. A value without a word is REFUSED: the operator itself reads it
 * as "no filter", which for a lookup would answer with the first rows of the
 * table as if they matched.
 *
 * SIZE. A lookup returns a few rows. More than one page is answered with a
 * `total` from a count (exact up to TABLE_LOOKUP_COUNT_CAP; a count that runs
 * past the statement deadline answers what it returned, marked), so the model
 * learns "there are 4,210 matches, add a word" instead of paging. The answer is
 * kept under a character budget by dropping whole rows from the end, so it is
 * always valid JSON.
 *
 * AN EMPTY ANSWER IS FEEDBACK. A lookup that found nothing with a text `eq` tries
 * the same filters again without regard to case (an exact eq reads an index, so
 * it goes first); still nothing, and it answers per filtered text column the
 * stored values that look like what was asked (tableLookupRows.nearestValues).
 * An empty search of 2+ words answers each word alone and the words common in its
 * rows (tableLookupWords.mts), which also notes an answer holding only part of the rows.
 *
 * RELATIONS AND DETAILS. A filter may name `<relation>.<column>` (one hop, under
 * the related table's own access filter) and a relation cell is answered with the
 * name of the row it points at. A details table (one row per row, through a single
 * unique relation) adds its readable fields as `<prefix>.<field>` columns.
 *
 * DERIVED VALUES. A column an app's derive rules fill and that is empty for a row
 * is answered as "null (not found)": the rules did not find it in the source text,
 * which may still hold it (search that column).
 *
 * FAILURE. A read that ran past the statement deadline answers `query_timeout`
 * with the fields of the read and a hint, never a value from a row; a batch
 * stops there and keeps what it found. Any other database error is a generic
 * refusal: the database's message stays in the server log.
 */

import { createRequire } from 'node:module';
import { isQueryTimeout, queryTimeoutAnswer } from './queryTimeout.mts';
import { lookupFilters, parseLookup } from './tableLookupParse.mts';
import { DISTINCT_TOP, MAX_CELL_CHARS, TIMEOUT_HINT, countCap, isObj } from './tableLookupShape.mts';
import type { Clause, Lookup, LookupCaps, LookupEntry, LookupPlan, LookupRun, LookupTarget, Obj, Row } from './tableLookupShape.mts';
import { CASE_FREE_NOTE, caseInsensitive, countRows, nearestNote, nearestText, nearestValues, readOf, withDetails, withRelationNames } from './tableLookupRows.mts';
import { batchPartNote, partNote, wordFeedback, wordNote } from './tableLookupWords.mts';
import { runOp } from './tableLookupOpsRun.mts';

export * from './tableLookupShape.mts';
export * from './tableLookupDescribe.mts';
export { computeProfile, liveProfile, profileFor, profileLiveRows } from './tableLookupProfile.mts';
export { parseLookup, lookupFilters } from './tableLookupParse.mts';
import { measuresLookup } from './tableLookupMeasures.mts';

/** What a derived column that is empty for a row answers. */
export const NOT_FOUND = 'null (not found)';
/**
 * Empty lookups of one batch that get feedback: nearest values (a read per filtered
 * column, at most two) and, for a search of two or more words, the words alone
 * (a count per word, at most five, and at most two sample reads).
 */
const MAX_FEEDBACK_LOOKUPS = 3;

const nodeRequire = createRequire(import.meta.url);

type QueryCompiler = {
    compileRecordList(t: unknown, o: Obj, a: unknown, r?: unknown): { sql: string; params: unknown[]; limit: number };
    compileRecordCount(t: unknown, o: Obj, a: unknown, r?: unknown): { sql: string; params: unknown[] };
    compileAggregate(t: unknown, o: Obj, a: unknown, r?: unknown): { sql: string; params: unknown[] };
    CompileError: new (m: string) => Error;
};
const qc = (): QueryCompiler => nodeRequire('./queryCompiler') as QueryCompiler;
const log = nodeRequire('../../telemetry/log') as { warn: (...a: unknown[]) => void };

// ── Running it ──────────────────────────────────────────────────────

function rowsOf(res: unknown): Row[] {
    if (Array.isArray(res)) return res as Row[];
    if (isObj(res) && Array.isArray(res.rows)) return res.rows as Row[];
    return [];
}

function timeoutOf(plan: LookupPlan, lookup: Lookup, done: number): Obj {
    const { filters } = lookupFilters(plan, lookup);
    const base = queryTimeoutAnswer({ filters, sort: plan.sort ?? undefined });
    return { error: base.error, code: base.code, fields: base.fields, hint: TIMEOUT_HINT, done };
}

async function runDistinct(target: LookupTarget, plan: LookupPlan): Promise<NonNullable<LookupRun['distinct']>> {
    const { filters, match } = lookupFilters(plan, plan.lookups[0]);
    const compiled = qc().compileAggregate(target.tableMeta, {
        filters, match,
        groupBy: [{ field: plan.distinct, as: 'value' }],
        aggregates: [{ fn: 'count', as: 'n' }],
        sort: { field: 'n', dir: 'desc' },
        limit: DISTINCT_TOP + 1,
        dialect: target.dialect,
    }, target.accessFilter, readOf(target, filters)?.related);
    const rows = rowsOf(await target.query(compiled.sql, compiled.params));
    const named = await withRelationNames(target, rows.slice(0, DISTINCT_TOP), plan.distinct ? [plan.distinct] : []);
    return {
        values: named.map((r) => ({ value: cellValue(r.value), count: Number(r.n) || 0 })),
        more: rows.length > DISTINCT_TOP,
    };
}

/** The rows of one filter list: the page and whether more match. */
async function readRows(target: LookupTarget, plan: LookupPlan, filters: Clause[], match: 'all' | 'any'): Promise<{ rows: Row[]; hasMore: boolean }> {
    const compiled = qc().compileRecordList(target.tableMeta, {
        filters, match,
        ...(plan.sort ? { sort: [plan.sort] } : {}),
        limit: plan.limit, maxLimit: plan.limit,
        dialect: target.dialect,
    }, target.accessFilter, readOf(target, filters));
    const all = rowsOf(await target.query(compiled.sql, compiled.params));
    // compileRecordList asks for limit+1 as a probe; the probe row never reaches a model.
    return { rows: all.slice(0, compiled.limit), hasMore: all.length > compiled.limit };
}

/** What an empty answer gets when the batch still has feedback to give: nearest values and the words alone. */
async function emptyFeedback(target: LookupTarget, plan: LookupPlan, lookup: Lookup, filters: Clause[]): Promise<Pick<LookupEntry, 'nearest' | 'words'>> {
    const nearest = await nearestValues(target, filters);
    const words = await wordFeedback(target, plan, lookup);
    return { ...(nearest ? { nearest } : {}), ...(words ? { words } : {}) };
}

async function runOne(target: LookupTarget, plan: LookupPlan, lookup: Lookup, i: number, feedback: boolean): Promise<LookupEntry> {
    const { filters, match } = lookupFilters(plan, lookup);
    let page = await readRows(target, plan, filters, match);
    let used = filters;
    let caseFree = false;
    if (!page.rows.length) {
        const ci = caseInsensitive(target, filters);
        if (ci) {
            const again = await readRows(target, plan, ci, match);
            if (again.rows.length) { page = again; used = ci; caseFree = true; }
        }
    }
    const { rows, hasMore } = page;
    const flags = caseFree ? { caseInsensitive: true } : {};
    if (!rows.length) {
        const extra = feedback ? await emptyFeedback(target, plan, lookup, filters) : {};
        return { i, rows, hasMore, total: 0, capped: false, ...extra };
    }
    if (!hasMore) return { i, rows, hasMore, total: rows.length, capped: false, ...flags };
    const n = await countRows(target, used, match);
    if (n === null) return { i, rows, hasMore, total: rows.length, capped: true, countUnknown: true, ...flags };
    const cap = countCap();
    return { i, rows, hasMore, total: Math.min(Math.max(n, rows.length), cap), capped: n > cap, ...flags };
}

/**
 * The reads of a plan, one lookup after another. A timeout stops the batch and
 * is answered (`timeout`); a compile error is the model's to fix (`error` with
 * the compiler's sentence); any other error is generic (`error`), its message in
 * the log only.
 */
export async function runLookup(target: LookupTarget, plan: LookupPlan): Promise<LookupRun> {
    const run: LookupRun = { entries: [] };
    let feedback = MAX_FEEDBACK_LOOKUPS;
    for (let i = 0; i < plan.lookups.length; i++) {
        try {
            if (plan.op) {
                const answer = await runOp(target, plan, plan.op);
                if (answer.timeout) run.timeout = timeoutOf(plan, plan.lookups[0], 0);
                else run.op = answer;
                break;
            }
            if (plan.distinct) { run.distinct = await runDistinct(target, plan); break; }
            const entry = await runOne(target, plan, plan.lookups[i], i, feedback > 0);
            if (entry.nearest || entry.words) feedback -= 1;
            entry.rows = await withRelationNames(target, await withDetails(target, entry.rows, plan.fields), plan.fields);
            run.entries.push(entry);
        } catch (e) {
            if (isQueryTimeout(e)) { run.timeout = timeoutOf(plan, plan.lookups[i], i); break; }
            if (e instanceof qc().CompileError) { run.error = `That lookup could not be built: ${(e as Error).message}`; break; }
            log.warn(`[TableLookup] a lookup on ${plan.table.id} failed: ${(e as Error)?.message}`);
            run.error = 'That query could not be run.';
            break;
        }
    }
    return run;
}

// ── The answer ──────────────────────────────────────────────────────

/** One cell as a model reads it: long text and objects are cut, visibly. */
function cellValue(v: unknown): unknown {
    if (v === null || v === undefined) return null;
    if (v instanceof Date) return v.toISOString();
    if (typeof v === 'number' || typeof v === 'boolean') return v;
    let s: string;
    if (typeof v === 'object') {
        try { s = JSON.stringify(v); } catch { s = String(v); }
    } else {
        s = String(v);
    }
    return s.length > MAX_CELL_CHARS ? `${s.slice(0, MAX_CELL_CHARS)}…` : s;
}

/**
 * The asked columns of one row, empty cells left out, `row_id` first when ids are
 * asked for. An empty derived column (`derived`) is kept as NOT_FOUND, so "the
 * rules found nothing" is not mistaken for "not asked".
 */
export function projectRow(row: Row, fields: string[], withIds: boolean, derived?: ReadonlySet<string>): Row {
    const out: Row = {};
    if (withIds) out.row_id = row.id ?? null;
    for (const key of fields) {
        const v = cellValue(row[key]);
        if (v === null || v === '') {
            if (derived && derived.has(key)) out[key] = NOT_FOUND;
            continue;
        }
        out[key] = v;
    }
    return out;
}

/**
 * The rows of a run as one flat list (each with its lookup index in a batch),
 * within `caps.maxChars`: rows are dropped from the end, each lookup keeping its
 * first row as long as anything can; `cut` and `dropped` say so.
 */
export function compact(entries: LookupEntry[], plan: LookupPlan, caps: LookupCaps, derived?: ReadonlySet<string>): { results: Row[]; kept: Row[]; cut: boolean; dropped: number; perLookup: number[] } {
    type Item = { lookup: number; first: boolean; out: Row; row: Row };
    const items: Item[] = [];
    for (const e of entries) {
        e.rows.forEach((row, k) => {
            const out = projectRow(row, plan.fields, caps.withIds, derived);
            items.push({ lookup: e.i, first: k === 0, row, out: plan.batch ? { lookup: e.i, ...out } : out });
        });
    }
    const size = (list: Item[]) => JSON.stringify(list.map((x) => x.out)).length;
    let kept = items;
    let dropped = 0;
    if (Number.isFinite(caps.maxChars) && size(kept) > caps.maxChars) {
        // Rows past the first of their lookup go first, from the end; then first rows, from the end.
        const order = [...items.keys()].filter((k) => !items[k].first).reverse()
            .concat([...items.keys()].filter((k) => items[k].first).reverse());
        const gone = new Set<number>();
        let total = size(items);
        for (const k of order) {
            if (total <= caps.maxChars) break;
            gone.add(k);
            total -= JSON.stringify(items[k].out).length + 1;
        }
        kept = items.filter((_, k) => !gone.has(k));
        dropped = gone.size;
    }
    const perLookup = plan.lookups.map((_, i) => kept.filter((x) => x.lookup === i).length);
    return { results: kept.map((x) => x.out), kept: kept.map((x) => x.row), cut: dropped > 0, dropped, perLookup };
}

/**
 * The answer of a run, the one shape every tool returns:
 *   { query, table, searched_fields?, results, returned, has_more, total, total_capped?,
 *     lookups?, notes?, cut?, dropped? }
 * or, for distinct, `values` and `more` instead of the rows. A timeout adds
 * `{ error, code: 'query_timeout', fields, hint, done }` to what was found
 * before it; any other failure is `{ error }` alone.
 */
export function lookupResult(plan: LookupPlan, run: LookupRun, caps: LookupCaps, derived?: ReadonlySet<string>): { output: Obj; rows: Row[] } {
    if (run.error) return { output: { error: run.error }, rows: [] };
    const head = resultHead(plan);
    const notes = [...plan.notes];
    if (plan.op) return { output: opResult(head, run, notes, caps), rows: [] };
    if (plan.distinct && run.distinct) {
        const fit = fitValues(run.distinct.values, caps.maxChars);
        const cut: Obj = fit.dropped > 0 ? { cut: true, dropped: fit.dropped } : {};
        if (fit.dropped > 0) notes.push(`${fit.dropped} value(s) were left out to keep this answer small: add a search or a filter.`);
        return { output: { ...head, distinct: plan.distinct, values: fit.values, more: run.distinct.more, ...cut, ...(notes.length ? { notes } : {}) }, rows: [] };
    }
    const packed = compact(run.entries, plan, caps, derived);
    const body: Obj = { ...head, results: packed.results, returned: packed.results.length };
    if (plan.batch) {
        body.lookups = run.entries.map((e) => batchEntry(plan, e, packed.perLookup[e.i] ?? 0));
        const part = batchPartNote(run.entries, packed.perLookup);
        if (part) notes.push(part);
    } else Object.assign(body, singleTotals(run.entries[0], packed.results.length, notes));
    feedbackNotes(run.entries, plan, notes);
    if (packed.cut) {
        body.cut = true;
        body.dropped = packed.dropped;
        notes.push(`${packed.dropped} row(s) were left out to keep this answer small: ask for fewer fields or fewer rows.`);
    }
    if (notes.length) body.notes = notes;
    if (run.timeout) Object.assign(body, run.timeout);
    return { output: body, rows: packed.kept };
}

/** What an op answered, with the plan's notes, cut to the budget by dropping listed values from the end. */
function opResult(head: Obj, run: LookupRun, notes: string[], caps: LookupCaps): Obj {
    if (!run.op) return { ...head, ...(run.timeout || {}), ...(notes.length ? { notes } : {}) };
    const own = Array.isArray(run.op.notes) ? run.op.notes as string[] : [];
    const body: Obj = { ...head, ...run.op };
    const all = [...notes, ...own];
    if (all.length) body.notes = all; else delete body.notes;
    let text = JSON.stringify(body);
    // A describe or find_values longer than the budget loses its listed values, last column first.
    const lists = [isObj(body.describe) ? body.describe.columns : null, isObj(body.find_values) ? body.find_values.values : null];
    for (const list of lists) {
        if (!Array.isArray(list)) continue;
        while (Number.isFinite(caps.maxChars) && text.length > caps.maxChars && list.length > 1) {
            list.pop();
            body.cut = true;
            text = JSON.stringify(body);
        }
    }
    return body;
}

/** Notes for entries that came back through a case-free retry, with nearest values, or with a count that stopped. */
function feedbackNotes(entries: LookupEntry[], plan: LookupPlan, notes: string[]): void {
    const where = (e: LookupEntry): string => (plan.batch ? `lookup ${e.i}: ` : '');
    for (const e of entries) {
        if (e.caseInsensitive) notes.push(`${where(e)}${CASE_FREE_NOTE}`);
        if (e.countUnknown) notes.push(`${where(e)}counting all matches took too long: more than ${e.rows.length} rows match.`);
    }
    const near = entries.filter((e) => e.nearest);
    if (near.length) notes.push(nearestNote(near.map((e) => `${where(e)}${nearestText(e.nearest || {})}`)));
    for (const e of entries) if (e.words) notes.push(`${where(e)}${wordNote(e.words)}`);
}

/** Distinct values within `maxChars`: the least common ones (at the end) are dropped first. */
function fitValues<V>(values: V[], maxChars: number): { values: V[]; dropped: number } {
    if (!Number.isFinite(maxChars)) return { values, dropped: 0 };
    let total = JSON.stringify(values).length;
    let keep = values.length;
    while (keep > 0 && total > maxChars) {
        keep -= 1;
        total -= JSON.stringify(values[keep]).length + (keep > 0 ? 1 : 0);
    }
    return { values: values.slice(0, keep), dropped: values.length - keep };
}

function resultHead(plan: LookupPlan): Obj {
    const first = plan.lookups[0];
    const searchText = plan.batch ? `${plan.lookups.length} lookups` : (first?.search ? `"${first.search}"` : '');
    return {
        query: `${plan.table.name}${searchText ? ` · ${searchText}` : ''}`,
        table: { id: plan.table.id, name: plan.table.name },
        ...(plan.searchFields.length ? { searched_fields: plan.searchFields } : {}),
    };
}

function batchEntry(plan: LookupPlan, e: LookupEntry, returned: number): Obj {
    const search = plan.lookups[e.i]?.search;
    return {
        i: e.i,
        ...(search ? { search } : {}),
        returned,
        total: e.total ?? e.rows.length,
        ...(e.capped ? { total_capped: true } : {}),
        has_more: !!e.hasMore,
    };
}

function singleTotals(e: LookupEntry | undefined, returned: number, notes: string[]): Obj {
    if (!e) return { has_more: false, total: 0 };
    const part = partNote(e, returned);
    if (part) notes.push(part);
    return { has_more: !!e.hasMore, total: e.total ?? e.rows.length, ...(e.capped ? { total_capped: true } : {}) };
}

/** Parse, run and answer in one go: `{ output, rows }` (rows: the raw rows behind `results`). */
export async function lookup(target: LookupTarget, args: unknown, caps: LookupCaps): Promise<{ output: Obj; rows: Row[]; plan?: LookupPlan }> {
    if (isObj(args) && args.measures !== undefined) return measuresLookup(target, args.measures);
    const parsed = parseLookup(args, target, caps);
    if ('error' in parsed) return { output: { error: parsed.error }, rows: [] };
    const run = await runLookup(target, parsed.plan);
    const derived = target.derived ? new Set(Object.keys(target.derived)) : undefined;
    return { ...lookupResult(parsed.plan, run, caps, derived), plan: parsed.plan };
}
