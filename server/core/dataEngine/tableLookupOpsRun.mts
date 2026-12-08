/**
 * Table lookup (./tableLookup.mts): running the calls that ask about a table
 * (tableLookupOps.mts), each under the call's search and filters and the target's
 * access filter, and shaping their answers.
 */

import { createRequire } from 'node:module';
import { lookupFilters } from './tableLookupParse.mts';
import { DISTINCT_TOP, VALUES_PER_COLUMN, isObj } from './tableLookupShape.mts';
import type { Clause, LookupOp, LookupPlan, LookupTarget, Obj, Row, TableProfile } from './tableLookupShape.mts';
import { describeColumns, columnText } from './tableLookupDescribe.mts';
import { liveProfile, profileFor } from './tableLookupProfile.mts';
import { CASE_FREE_NOTE, caseInsensitive, nearestNote, nearestText, nearestValues, relatedFor, usesRelated, withRelationNames } from './tableLookupRows.mts';
import { isQueryTimeout } from './queryTimeout.mts';

const nodeRequire = createRequire(import.meta.url);

type Compiled = { sql: string; params: unknown[] };
type QueryCompiler = {
    compileAggregate(t: unknown, o: Obj, a: unknown, r?: unknown): Compiled;
    compileValueSearch(t: unknown, o: Obj, a: unknown, r?: unknown): Compiled;
};
const qc = (): QueryCompiler => nodeRequire('./queryCompiler') as QueryCompiler;

function rowsOf(res: unknown): Row[] {
    if (Array.isArray(res)) return res as Row[];
    if (isObj(res) && Array.isArray(res.rows)) return res.rows as Row[];
    return [];
}

const pct = (share: number): string => `${Math.round(share * 1000) / 10}%`;

/** The related tables a read hands the compiler: only when a filter goes through one, so plain SQL stays as it was. */
function relatedOf(target: LookupTarget, filters: unknown): ReturnType<typeof relatedFor> {
    return usesRelated(filters) ? relatedFor(target) : undefined;
}

// ── describe ────────────────────────────────────────────────────────

function describedColumn(target: LookupTarget, key: string, profile: TableProfile | null): Obj {
    const [d] = describeColumns(target.tableMeta, [key], { related: target.related, details: target.details, derived: target.derived });
    const out: Obj = { column: d ? columnText(d) : key };
    const p = profile && profile.columns[key];
    if (!p) return out;
    out.filled = pct(p.fill);
    if (p.distinct !== undefined) out.different_values = p.distinct;
    if (p.min !== undefined) { out.lowest = p.min; out.highest = p.max; }
    if (p.top && p.top.length) {
        out.values = p.top.map((t) => ({ value: t.value, rows: t.count }));
        out.all_values_listed = p.complete === true;
    }
    return out;
}

async function runDescribe(target: LookupTarget, op: Extract<LookupOp, { kind: 'describe' }>): Promise<Obj> {
    const own = op.columns.filter((k) => !k.includes('.'));
    let answer: { profile: TableProfile | null; stale?: boolean; note?: string };
    if (target.profile) answer = await target.profile('describe', target);
    else answer = own.length ? await liveProfile(target, own) : { profile: null };
    const profile = profileFor(answer.profile, own);
    const notes: string[] = [];
    if (answer.note) notes.push(answer.note);
    if (answer.stale) notes.push('This profile is older than the latest changes to the table; counts may be off a little.');
    return {
        describe: {
            ...(profile ? { rows: profile.rows, profiled_at: profile.computedAt } : {}),
            columns: op.columns.map((k) => describedColumn(target, k, profile)),
        },
        ...(notes.length ? { notes } : {}),
    };
}

// ── find_values ─────────────────────────────────────────────────────

async function runFindValues(target: LookupTarget, plan: LookupPlan, op: Extract<LookupOp, { kind: 'find_values' }>): Promise<Obj> {
    const { filters, match } = lookupFilters(plan, plan.lookups[0]);
    // compileValueSearch uses it on Postgres only.
    const trigram = target.trigram ? await target.trigram() : null;
    const values: Obj[] = [];
    const without: string[] = [];
    for (const column of op.columns) {
        const c = qc().compileValueSearch(target.tableMeta, {
            field: column, terms: op.terms, limit: VALUES_PER_COLUMN, trigram, filters, match, dialect: target.dialect,
        }, target.accessFilter, relatedOf(target, filters));
        const rows = rowsOf(await target.query(c.sql, c.params));
        if (!rows.length) without.push(column);
        for (const r of rows) values.push({ column, value: r.value, rows: Number(r.n) || 0 });
    }
    const notes = [values.length
        ? 'Filter with eq (or in) on these exact values.'
        : `No stored value of ${op.columns.join(', ')} holds ${op.terms.map((t) => `"${t}"`).join(' or ')}: try another spelling, a shorter part, or a word search.`];
    return {
        find_values: {
            terms: op.terms, ...(trigram ? { similar_spellings: true } : {}), values,
            ...(values.length && without.length ? { no_match_in: without } : {}),
        },
        notes,
    };
}

// ── aggregate ───────────────────────────────────────────────────────

type AggregateOp = Extract<LookupOp, { kind: 'aggregate' }>;

async function aggregateRows(target: LookupTarget, op: AggregateOp, filters: unknown, match: unknown): Promise<Row[]> {
    const groupBy = op.groupBy.map((field, i) => ({ field, as: `g${i}` }));
    const asked = { fn: op.fn, ...(op.field ? { field: op.field } : {}), as: 'value' };
    // Without groups, the rows that matched are counted beside the answer: a sum of 0 over rows that matched is an answer.
    const matched = !groupBy.length && op.fn !== 'count' ? [{ fn: 'count', as: 'matched' }] : [];
    const c = qc().compileAggregate(target.tableMeta, {
        filters, match, groupBy,
        aggregates: [asked, ...matched],
        ...(groupBy.length ? { sort: { field: 'value', dir: 'desc' } } : {}),
        limit: DISTINCT_TOP + 1, dialect: target.dialect,
    }, target.accessFilter, relatedOf(target, filters));
    return rowsOf(await target.query(c.sql, c.params));
}

/** No row matched: no group, or a count of 0 (the count asked, or the rows counted beside a sum, avg, min or max). */
function aggregateEmpty(rows: Row[], op: AggregateOp): boolean {
    if (op.groupBy.length) return rows.length === 0;
    const n = op.fn === 'count' ? rows[0]?.value : rows[0]?.matched;
    return !(Number(n) > 0);
}

/**
 * The aggregate's rows, with the same second chances a row lookup gets: an eq on text
 * that found nothing is tried again without case, and what is still empty is answered
 * with the stored values that come closest.
 */
async function aggregateWithFeedback(target: LookupTarget, op: AggregateOp, filters: Clause[], match: unknown): Promise<{ rows: Row[]; notes: string[] }> {
    const rows = await aggregateRows(target, op, filters, match);
    if (!aggregateEmpty(rows, op)) return { rows, notes: [] };
    const ci = caseInsensitive(target, filters);
    if (ci) {
        const again = await aggregateRows(target, op, ci, match);
        if (!aggregateEmpty(again, op)) return { rows: again, notes: [CASE_FREE_NOTE] };
    }
    const near = await nearestValues(target, filters);
    return { rows, notes: near ? [nearestNote([nearestText(near)])] : [] };
}

async function runAggregate(target: LookupTarget, plan: LookupPlan, op: AggregateOp): Promise<Obj> {
    const { filters, match } = lookupFilters(plan, plan.lookups[0]);
    const { rows, notes } = await aggregateWithFeedback(target, op, filters, match);
    const head = { op: op.fn, ...(op.field ? { field: op.field } : {}) };
    if (!op.groupBy.length) return { aggregate: { ...head, value: rows[0]?.value ?? null }, ...(notes.length ? { notes } : {}) };
    const named = await withRelationNames(target, rows.slice(0, DISTINCT_TOP).map((r) => {
        const g: Row = {};
        op.groupBy.forEach((f, i) => { g[f] = r[`g${i}`]; });
        return { ...g, __value: r.value };
    }), op.groupBy);
    const groups = named.map((r) => {
        const g: Obj = {};
        for (const f of op.groupBy) g[f] = r[f] ?? null;
        return { ...g, value: r.__value ?? null };
    });
    if (rows.length > DISTINCT_TOP) notes.push(`Only the ${DISTINCT_TOP} largest groups are listed: add a filter to see others.`);
    return {
        aggregate: { ...head, group_by: op.groupBy, groups, more: rows.length > DISTINCT_TOP },
        ...(notes.length ? { notes } : {}),
    };
}

/** The answer of an op, or `{ timeout: true }` when a read ran past the statement deadline (the caller answers it). */
export async function runOp(target: LookupTarget, plan: LookupPlan, op: LookupOp): Promise<Obj> {
    try {
        if (op.kind === 'describe') return await runDescribe(target, op);
        if (op.kind === 'find_values') return await runFindValues(target, plan, op);
        return await runAggregate(target, plan, op);
    } catch (e) {
        if (isQueryTimeout(e)) return { timeout: true };
        throw e;
    }
}
