/**
 * App Studio data model: which columns a stored computed field reads, and the
 * order that follows from it.
 *
 * On SQLite a stored computed field is a generated column, and a generated
 * column that reads another column pins it: the database does not drop or
 * convert a column while a generated column still reads it. The migration
 * planner therefore has to know, for every change, which stored computed fields
 * read the changed column (directly or through other stored computed fields),
 * drop those first (the readers before what they read) and add them back
 * afterwards (what is read before its readers). On Postgres a stored computed
 * field is a plain column that the table's row trigger assigns
 * (storedComputedTrigger.mts): nothing is pinned, and the same reading gives
 * the order of the assignments and the fields a change makes stale. The
 * validator uses it to refuse a stored computed field that names a column its
 * table does not have, and a circle of fields that read each other.
 *
 * The expression is read as the tokens of computedExprGuard.js, never with a
 * pattern over its text: a name inside a string literal is not a read, and a
 * word in a place where only syntax can stand (a type after AS, a function
 * before its parenthesis) is not a column.
 *
 * Names compare in lower case: a bare name is case-insensitive in both engines
 * and field keys are lower case.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface ExprToken { kind: 'string' | 'number' | 'word' | 'quoted' | 'op'; text: string; at: number; end: number }

const guard = nodeRequire('./computedExprGuard.js') as {
    tokenize: (expr: string) => { tokens: ExprToken[] } | { error: string };
    KEYWORDS: Set<string>;
    FUNCTIONS: Set<string>;
};
const { isColumnlessLinkField } = nodeRequire('./linkedFields.js') as { isColumnlessLinkField: (f: unknown) => boolean };
const { SYSTEM_COLUMNS } = nodeRequire('./vocabulary.js') as { SYSTEM_COLUMNS: readonly string[] };

export interface DepField {
    id: string;
    key: string;
    type?: string;
    computed?: { expr?: unknown; stored?: unknown; type?: unknown } | null;
    [k: string]: unknown;
}
export interface DepTable { id?: string; key?: string; fields?: DepField[] }

/** A name an expression reads, with its place in the text. */
export interface ColumnRef { name: string; quoted: boolean; at: number; end: number }

/** Words that shape an expression and can never be a bare column name. */
const STRUCTURAL = new Set([
    'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'AND', 'OR', 'NOT', 'IS', 'NULL', 'IN', 'LIKE', 'GLOB', 'BETWEEN', 'ESCAPE',
    'CAST', 'AS', 'TRUE', 'FALSE', 'COLLATE', 'CURRENT_DATE', 'CURRENT_TIME', 'CURRENT_TIMESTAMP',
    // Syntax the guard's keyword list does not name but an expression can hold
    // (extract(… FROM …), trim(BOTH … FROM …), IS DISTINCT FROM, AT TIME ZONE, type names of two words).
    'FROM', 'FOR', 'BOTH', 'LEADING', 'TRAILING', 'DISTINCT', 'ISNULL', 'NOTNULL', 'ILIKE', 'SIMILAR', 'TO', 'REGEXP',
    'MATCH', 'SYMMETRIC', 'AT', 'ZONE', 'WITH', 'WITHOUT', 'PRECISION', 'VARYING', 'PLACING', 'UNKNOWN',
]);

const isWord = (t: ExprToken | undefined, upper: string): boolean => !!t && t.kind === 'word' && t.text.toUpperCase() === upper;
const isOp = (t: ExprToken | undefined, text: string): boolean => !!t && t.kind === 'op' && t.text === text;

/** Is the token at `k` in a place where a column name can stand? */
function inColumnPosition(tokens: ExprToken[], k: number): boolean {
    const t = tokens[k];
    const prev = tokens[k - 1];
    const next = tokens[k + 1];
    // A collation name, quoted or not.
    if (isWord(prev, 'COLLATE')) return false;
    if (t.kind === 'quoted') return true;
    // A call, or a keyword before a parenthesis.
    if (isOp(next, '(')) return false;
    // A typed literal: date '2026-01-01', interval '1 day'.
    if (next && next.kind === 'string') return false;
    // A type name: CAST(x AS integer), x::numeric.
    if (isWord(prev, 'AS') || isOp(prev, '::')) return false;
    // The date part of extract(year FROM x).
    if (isOp(prev, '(') && isWord(tokens[k - 2], 'EXTRACT')) return false;
    // AT TIME ZONE.
    if (isWord(t, 'TIME') && isWord(next, 'ZONE')) return false;
    return !STRUCTURAL.has(t.text.toUpperCase());
}

/**
 * The names an expression reads, in the order they stand. Empty for a text that
 * is not an expression (the guard reports that one).
 */
export function columnRefs(expr: unknown): ColumnRef[] {
    if (typeof expr !== 'string' || !expr) return [];
    const lexed = guard.tokenize(expr);
    if ('error' in lexed) return [];
    const out: ColumnRef[] = [];
    lexed.tokens.forEach((t, k) => {
        if (t.kind !== 'word' && t.kind !== 'quoted') return;
        if (!inColumnPosition(lexed.tokens, k)) return;
        out.push({ name: t.text.toLowerCase(), quoted: t.kind === 'quoted', at: t.at, end: t.end });
    });
    return out;
}

/** A computed field with a column: a generated column on SQLite, a column the table's row trigger assigns on Postgres. */
export function isStoredComputedField(f: DepField | null | undefined): boolean {
    return !!f && f.type === 'computed' && !!f.computed && typeof f.computed === 'object' && f.computed.stored === true;
}

/** A field with a column of its own (not a lookup, rollup, many relation or read-time computed field). */
export function hasOwnColumn(f: DepField | null | undefined): boolean {
    if (!f || isColumnlessLinkField(f)) return false;
    return f.type !== 'computed' || isStoredComputedField(f);
}

const exprOf = (f: DepField): string => (f.computed && typeof f.computed.expr === 'string' ? f.computed.expr : '');
const fieldsOf = (table: DepTable | null | undefined): DepField[] => (table && Array.isArray(table.fields)
    ? table.fields.filter((f) => f && typeof f === 'object' && typeof f.id === 'string' && typeof f.key === 'string') : []);

/**
 * The fields of `table` an expression names, each once, in the order they are
 * first named. Over-reads on purpose where the text is ambiguous (a field keyed
 * like a type name counts wherever that word could be a column): an extra entry
 * costs a recompute, a missed one fails the migration.
 */
export function referencedFields(expr: unknown, table: DepTable | null | undefined): DepField[] {
    const byKey = new Map(fieldsOf(table).map((f) => [f.key.toLowerCase(), f]));
    const out: DepField[] = [];
    for (const ref of columnRefs(expr)) {
        const f = byKey.get(ref.name);
        if (f && !out.includes(f)) out.push(f);
    }
    return out;
}

/** The field keys of `table` an expression reads. */
export function referencedKeys(expr: unknown, table: DepTable | null | undefined): string[] {
    return referencedFields(expr, table).map((f) => f.key);
}

/** Per stored computed field of the table: the ids of the fields its expression reads. */
export function computedGraph(table: DepTable | null | undefined): Map<string, string[]> {
    const graph = new Map<string, string[]>();
    for (const f of fieldsOf(table)) {
        if (isStoredComputedField(f)) graph.set(f.id, referencedFields(exprOf(f), table).map((r) => r.id));
    }
    return graph;
}

/**
 * The stored computed fields that read one of `seedIds`, directly or through
 * other stored computed fields. A seed is in the answer only when it reads
 * another seed itself.
 */
export function dependentsOf(table: DepTable | null | undefined, seedIds: Iterable<string>): Set<string> {
    const graph = computedGraph(table);
    const reached = new Set<string>(seedIds);
    const out = new Set<string>();
    let grew = true;
    while (grew) {
        grew = false;
        for (const [id, reads] of graph) {
            if (out.has(id) || !reads.some((r) => r !== id && reached.has(r))) continue;
            out.add(id);
            if (!reached.has(id)) reached.add(id);
            grew = true;
        }
    }
    return out;
}

/**
 * `ids` (stored computed fields of the table) ordered so that a field comes
 * after every field in `ids` it reads; fields that do not depend on each other
 * keep the table's order. Fields caught in a circle come last, in table order
 * (the validator refuses such a model before a plan is ever made).
 */
export function topoOrder(table: DepTable | null | undefined, ids: Iterable<string>): string[] {
    const graph = computedGraph(table);
    const wanted = new Set(ids);
    const order = fieldsOf(table).map((f) => f.id).filter((id) => wanted.has(id));
    const done = new Set<string>();
    const out: string[] = [];
    let progressed = true;
    while (out.length < order.length && progressed) {
        progressed = false;
        for (const id of order) {
            if (done.has(id)) continue;
            const waits = (graph.get(id) || []).some((r) => r !== id && wanted.has(r) && !done.has(r));
            if (waits) continue;
            done.add(id);
            out.push(id);
            progressed = true;
        }
    }
    for (const id of order) if (!done.has(id)) out.push(id);
    return out;
}

/** The keys of a circle of stored computed fields that read each other (first key repeated at the end), or null. */
export function findCycle(table: DepTable | null | undefined): string[] | null {
    const graph = computedGraph(table);
    const keyOf = new Map(fieldsOf(table).map((f) => [f.id, f.key]));
    const state = new Map<string, 'open' | 'done'>();
    const path: string[] = [];
    const visit = (id: string): string[] | null => {
        state.set(id, 'open');
        path.push(id);
        for (const next of graph.get(id) || []) {
            if (!graph.has(next)) continue;
            if (state.get(next) === 'open') return [...path.slice(path.indexOf(next)), next];
            if (!state.has(next)) {
                const found = visit(next);
                if (found) return found;
            }
        }
        path.pop();
        state.set(id, 'done');
        return null;
    };
    for (const id of graph.keys()) {
        if (state.has(id)) continue;
        const found = visit(id);
        if (found) return found.map((x) => keyOf.get(x) || x);
    }
    return null;
}

export interface MissingRead {
    /** The name the expression reads. */
    name: string;
    /** Why it is not a column: no field of that key, or a field without a column. */
    why: 'unknown' | 'no_column';
    /** The keys of the stored computed fields that read it. */
    readers: string[];
}

/**
 * The names stored computed fields of the table read that are not a column of
 * it. A bare word that is a keyword, a type name or a function name is never
 * reported: only a name that can be nothing but a column counts, so an
 * expression the database accepts is not refused here.
 */
export function missingReads(table: DepTable | null | undefined): MissingRead[] {
    const fields = fieldsOf(table);
    const byKey = new Map(fields.map((f) => [f.key.toLowerCase(), f]));
    const found = new Map<string, MissingRead>();
    for (const f of fields) {
        if (!isStoredComputedField(f)) continue;
        for (const ref of columnRefs(exprOf(f))) {
            if (SYSTEM_COLUMNS.includes(ref.name)) continue;
            const target = byKey.get(ref.name);
            if (target && hasOwnColumn(target)) continue;
            if (!target && !ref.quoted && (guard.KEYWORDS.has(ref.name.toUpperCase()) || guard.FUNCTIONS.has(ref.name))) continue;
            const entry = found.get(ref.name) || { name: ref.name, why: target ? 'no_column' as const : 'unknown' as const, readers: [] };
            if (!entry.readers.includes(f.key)) entry.readers.push(f.key);
            found.set(ref.name, entry);
        }
    }
    return [...found.values()];
}
