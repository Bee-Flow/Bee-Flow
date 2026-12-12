/**
 * A measure query over more than one fact table (budget against actuals): which measures each
 * fact folds, and how a `by`, a filter or a date of the query is read from each fact.
 *
 * Every fact groups apart under its own access predicate; the groups are joined afterwards on
 * the by keys they share (measurePipeline.mts). A by is written as a path on any one fact; on
 * every other fact it is the path that reaches the same field of the same table along single
 * relations (the shortest one, at most STUDIO_MEASURE_MAX_PATH_HOPS long). A by or a filter that
 * does not reach every fact is refused with a sentence that says which fact and what it can be
 * split by instead; two shortest paths to the same table are refused as ambiguous.
 *
 * The date of a fact is the by's date field when the fact has that field, else the dateField of
 * the fact's measures (they must agree).
 */

import { findTable, tableIdentity, walkPath, valueKind, tableRefusal, type Model, type Table, type Field } from './measurePaths.mts';
import { fail } from './measureFilters.mts';
import type { Measure } from './measureCalc.mts';

export type Fact = { id: string; table: Table; bases: Measure[] };

const idOf = (t: Table): string => String(t.id ?? t.key);

/** The base measures grouped by the table they fold, in the order the measures came. */
export function factsOf(model: Model, bases: Measure[]): Fact[] {
    const out = new Map<string, Fact>();
    for (const m of bases) {
        const id = tableIdentity(model, m.table);
        const table = id ? findTable(model, m.table) : null;
        if (!id || !table) return fail(`measure "${String(m.key)}" reads table ${String(m.table)}, which is not in this app`);
        const refused = tableRefusal(table);
        if (refused) fail(refused);
        const fact = out.get(id) ?? { id, table, bases: [] };
        fact.bases.push(m);
        out.set(id, fact);
    }
    return [...out.values()];
}

type Edge = { field: Field; to: Table };

/** The single relations out of a table, to tables a measure may read. */
function edgesOf(model: Model, table: Table): Edge[] {
    const out: Edge[] = [];
    for (const field of Array.isArray(table.fields) ? table.fields : []) {
        if (!field || field.type !== 'relation' || !field.relation || field.relation.many === true) continue;
        const to = findTable(model, field.relation.table);
        if (to && !tableRefusal(to)) out.push({ field, to });
    }
    return out;
}

/**
 * The relation keys from `from` to `target` along the shortest walk (an empty list when they are
 * the same table), null when there is none within `maxHops`, or 'ambiguous' when two shortest
 * walks end there.
 */
function shortestWalk(model: Model, from: Table, target: Table, maxHops: number): string[] | null | 'ambiguous' {
    if (idOf(from) === idOf(target)) return [];
    let frontier: { table: Table; path: string[] }[] = [{ table: from, path: [] }];
    const seen = new Set([idOf(from)]);
    for (let depth = 0; depth < maxHops && frontier.length; depth += 1) {
        const next: { table: Table; path: string[] }[] = [];
        const found: string[][] = [];
        for (const node of frontier) {
            for (const edge of edgesOf(model, node.table)) {
                const path = [...node.path, String(edge.field.key)];
                if (idOf(edge.to) === idOf(target)) found.push(path);
                else if (!seen.has(idOf(edge.to))) next.push({ table: edge.to, path });
            }
        }
        if (found.length > 1) return 'ambiguous';
        if (found.length === 1) return found[0];
        for (const n of next) seen.add(idOf(n.table));
        frontier = next;
    }
    return null;
}

/** The field a path ends in on its own fact, from the first fact it walks on. */
function anchorOf(model: Model, facts: Fact[], path: string, maxHops: number): { table: Table; field: Field } | null {
    for (const f of facts) {
        const walked = walkPath(model, f.table, path, maxHops);
        if (!('error' in walked)) return { table: walked.table, field: walked.field };
    }
    return null;
}

/** What a fact can be split by instead: the by paths that reach it, and a date when it has one. */
function alternatives(ok: string[], hasDate: boolean): string {
    const words = [...ok.map((p) => p.split('.').slice(-2).join('.')), ...(hasDate ? ['a date such as month'] : [])];
    if (!words.length) return 'a field both tables reach';
    return words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
}

/**
 * The table a single relation points at, or null. A path that ends in a relation splits by the
 * related row: another fact reaches that table and reads the key of its last relation (or the
 * row's own id when it is that table).
 */
function relatedTable(model: Model, field: Field): Table | null {
    const relation = field.type === 'relation' ? field.relation : null;
    return relation && relation.many !== true ? findTable(model, relation.table) : null;
}

/**
 * The path of `path` on each fact, keyed by fact id. With one fact it is the path itself. A
 * path that reaches no field, or does not reach every fact, is refused (see the header).
 */
export function pathPerFact(model: Model, facts: Fact[], path: string, maxHops: number, ctx: { what: string; reachable: string[]; dated: boolean }): Map<string, string> {
    const out = new Map<string, string>();
    if (facts.length === 1) { out.set(facts[0].id, path); return out; }
    const anchor = anchorOf(model, facts, path, maxHops);
    if (!anchor) return fail(`${ctx.what} "${path}" is no field of the tables these measures read`);
    const rel = relatedTable(model, anchor.field);
    const target = rel ?? anchor.table;
    const parts = path.split('.');
    const word = parts.length > 1 ? parts[parts.length - 2] : parts[0];
    for (const f of facts) {
        const own = walkPath(model, f.table, path, maxHops);
        if (!('error' in own) && idOf(own.table) === idOf(anchor.table) && own.field.key === anchor.field.key) { out.set(f.id, path); continue; }
        const walk = shortestWalk(model, f.table, target, maxHops);
        if (walk === 'ambiguous') fail(`"${String(f.table.key)}" reaches "${String(target.key)}" along two relations; split by a field of "${String(f.table.key)}" itself`);
        if (walk === null) fail(`"${String(f.table.key)}" has no ${word}; split by ${alternatives(ctx.reachable, ctx.dated)}`);
        const steps = walk as string[];
        out.set(f.id, rel ? (steps.length ? steps.join('.') : 'id') : [...steps, String(anchor.field.key)].join('.'));
    }
    return out;
}

/** The date a fact is split or ranged by: the by's field when the fact has it, else its measures' dateField. */
export function dateFieldFor(model: Model, fact: Fact, byDate: string | null): string {
    if (byDate) {
        const own = walkPath(model, fact.table, byDate, 0);
        if (!('error' in own) && valueKind(own.field) === 'date') return byDate;
    }
    const dates = [...new Set(fact.bases.map((m) => m.dateField).filter((d): d is string => typeof d === 'string' && !!d))];
    if (dates.length > 1) fail(`the measures of "${String(fact.table.key)}" are read over different dates (${dates.join(', ')}); ask them in separate queries`);
    if (dates.length === 1) return dates[0];
    return fail(byDate
        ? `"${String(fact.table.key)}" has no date "${byDate}"; give its measures a dateField`
        : `the measures of "${String(fact.table.key)}" have no date to read a period over; give them a dateField`);
}

/** True when the query's measures fold more than one table. */
export function isMultiFact(model: Model, bases: Measure[]): boolean {
    return new Set(bases.map((m) => tableIdentity(model, m.table) ?? `?${String(m.table)}`)).size > 1;
}
