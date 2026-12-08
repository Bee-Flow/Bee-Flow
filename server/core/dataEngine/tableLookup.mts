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
 * `total` from a capped count (it stops reading at COUNT_CAP + 1), so the model
 * learns "there are 1000+ matches, add a word" instead of paging. The answer is
 * kept under a character budget by dropping whole rows from the end, so it is
 * always valid JSON.
 *
 * FAILURE. A read that ran past the statement deadline answers `query_timeout`
 * with the fields of the read and a hint, never a value from a row; a batch
 * stops there and keeps what it found. Any other database error is a generic
 * refusal: the database's message stays in the server log.
 */

import { createRequire } from 'node:module';
import { isQueryTimeout, queryTimeoutAnswer } from './queryTimeout.mts';
import { lookupFilters, parseLookup } from './tableLookupParse.mts';
import { COUNT_CAP, DISTINCT_TOP, MAX_CELL_CHARS, TIMEOUT_HINT, isObj } from './tableLookupShape.mts';
import type { Lookup, LookupCaps, LookupEntry, LookupPlan, LookupRun, LookupTarget, Obj, Row } from './tableLookupShape.mts';

export * from './tableLookupShape.mts';
export { parseLookup, lookupFilters } from './tableLookupParse.mts';

const nodeRequire = createRequire(import.meta.url);

type QueryCompiler = {
    compileRecordList(t: unknown, o: Obj, a: unknown): { sql: string; params: unknown[]; limit: number };
    compileRecordCount(t: unknown, o: Obj, a: unknown): { sql: string; params: unknown[] };
    compileAggregate(t: unknown, o: Obj, a: unknown): { sql: string; params: unknown[] };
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
    }, target.accessFilter);
    const rows = rowsOf(await target.query(compiled.sql, compiled.params));
    return {
        values: rows.slice(0, DISTINCT_TOP).map((r) => ({ value: cellValue(r.value), count: Number(r.n) || 0 })),
        more: rows.length > DISTINCT_TOP,
    };
}

async function runOne(target: LookupTarget, plan: LookupPlan, lookup: Lookup, i: number): Promise<LookupEntry> {
    const { filters, match } = lookupFilters(plan, lookup);
    const compiled = qc().compileRecordList(target.tableMeta, {
        filters, match,
        ...(plan.sort ? { sort: [plan.sort] } : {}),
        limit: plan.limit, maxLimit: plan.limit,
        dialect: target.dialect,
    }, target.accessFilter);
    const all = rowsOf(await target.query(compiled.sql, compiled.params));
    // compileRecordList asks for limit+1 as a probe; the probe row never reaches a model.
    const rows = all.slice(0, compiled.limit);
    const hasMore = all.length > compiled.limit;
    if (!hasMore) return { i, rows, hasMore, total: rows.length, capped: false };
    const count = qc().compileRecordCount(target.tableMeta, { filters, match, cap: COUNT_CAP + 1, dialect: target.dialect }, target.accessFilter);
    const n = Number(rowsOf(await target.query(count.sql, count.params))[0]?.total) || rows.length;
    return { i, rows, hasMore, total: Math.min(n, COUNT_CAP), capped: n > COUNT_CAP };
}

/**
 * The reads of a plan, one lookup after another. A timeout stops the batch and
 * is answered (`timeout`); a compile error is the model's to fix (`error` with
 * the compiler's sentence); any other error is generic (`error`), its message in
 * the log only.
 */
export async function runLookup(target: LookupTarget, plan: LookupPlan): Promise<LookupRun> {
    const run: LookupRun = { entries: [] };
    for (let i = 0; i < plan.lookups.length; i++) {
        try {
            if (plan.distinct) { run.distinct = await runDistinct(target, plan); break; }
            run.entries.push(await runOne(target, plan, plan.lookups[i], i));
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

/** The asked columns of one row, empty cells left out, `row_id` first when ids are asked for. */
export function projectRow(row: Row, fields: string[], withIds: boolean): Row {
    const out: Row = {};
    if (withIds) out.row_id = row.id ?? null;
    for (const key of fields) {
        const v = cellValue(row[key]);
        if (v === null || v === '') continue;
        out[key] = v;
    }
    return out;
}

/**
 * The rows of a run as one flat list (each with its lookup index in a batch),
 * within `caps.maxChars`: rows are dropped from the end, each lookup keeping its
 * first row as long as anything can; `cut` and `dropped` say so.
 */
export function compact(entries: LookupEntry[], plan: LookupPlan, caps: LookupCaps): { results: Row[]; kept: Row[]; cut: boolean; dropped: number; perLookup: number[] } {
    type Item = { lookup: number; first: boolean; out: Row; row: Row };
    const items: Item[] = [];
    for (const e of entries) {
        e.rows.forEach((row, k) => {
            const out = projectRow(row, plan.fields, caps.withIds);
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
export function lookupResult(plan: LookupPlan, run: LookupRun, caps: LookupCaps): { output: Obj; rows: Row[] } {
    if (run.error) return { output: { error: run.error }, rows: [] };
    const head = resultHead(plan);
    const notes = [...plan.notes];
    if (plan.distinct && run.distinct) {
        const fit = fitValues(run.distinct.values, caps.maxChars);
        const cut: Obj = fit.dropped > 0 ? { cut: true, dropped: fit.dropped } : {};
        if (fit.dropped > 0) notes.push(`${fit.dropped} value(s) were left out to keep this answer small: add a search or a filter.`);
        return { output: { ...head, distinct: plan.distinct, values: fit.values, more: run.distinct.more, ...cut, ...(notes.length ? { notes } : {}) }, rows: [] };
    }
    const packed = compact(run.entries, plan, caps);
    const body: Obj = { ...head, results: packed.results, returned: packed.results.length };
    if (plan.batch) body.lookups = run.entries.map((e) => batchEntry(plan, e, packed.perLookup[e.i] ?? 0));
    else Object.assign(body, singleTotals(run.entries[0], notes));
    if (packed.cut) {
        body.cut = true;
        body.dropped = packed.dropped;
        notes.push(`${packed.dropped} row(s) were left out to keep this answer small: ask for fewer fields or fewer rows.`);
    }
    if (notes.length) body.notes = notes;
    if (run.timeout) Object.assign(body, run.timeout);
    return { output: body, rows: packed.kept };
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

function singleTotals(e: LookupEntry | undefined, notes: string[]): Obj {
    if (!e) return { has_more: false, total: 0 };
    if (e.hasMore) notes.push('More rows match than were returned: add a distinctive word or a filter rather than paging.');
    return { has_more: !!e.hasMore, total: e.total ?? e.rows.length, ...(e.capped ? { total_capped: true } : {}) };
}

/** Parse, run and answer in one go: `{ output, rows }` (rows: the raw rows behind `results`). */
export async function lookup(target: LookupTarget, args: unknown, caps: LookupCaps): Promise<{ output: Obj; rows: Row[]; plan?: LookupPlan }> {
    const parsed = parseLookup(args, target, caps);
    if ('error' in parsed) return { output: { error: parsed.error }, rows: [] };
    const run = await runLookup(target, parsed.plan);
    return { ...lookupResult(parsed.plan, run, caps), plan: parsed.plan };
}
