/**
 * Which columns of an answer to the AI model hold a person's value (aiDataPayload.mts masks them):
 * a table's own person columns, and the keys a saved dataset or a measure answers them under (a
 * group's alias, a date bucket, a group through a relation, a min or max of a personal column, a
 * measure split by a path that ends on one).
 *
 * A field can carry a person's value without being a person column itself; personalFieldsOf
 * follows each field to where its value comes from:
 *
 *   lookup    the field it reads on the related table is personal there (a raw table counts its
 *             columns whose name says person, as when it is read itself)
 *   rollup    any figure but a count over a personal field of the child table
 *   computed  its expression reads a personal field of the same row
 *   derive    a rule whose source, condition, formula, expression or code names a personal field:
 *             the fields it fills (a details set fills fields of another table)
 *   recipe    a model table's column whose lineage reads a personal field of an input table; a
 *             count too when what it counts was computed by a formula (computedColumn)
 *
 * Followed through other tables up to MAX_HOPS deep, and within a row until nothing new is found.
 */

import { createRequire } from 'node:module';

import { referencedKeys } from '../../core/dataEngine/dataModel/computedDeps.mts';
import { isLayerTable, isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { planRecipe, recipeRoots, type Column } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { detailsSetsOf, rulesOf, ruleTargetKeys } from '../derive/deriveShape.mts';
import { ANY_HOPS, walkPath, type Model as MeasureModel, type Table as MeasureTable } from '../../core/dataEngine/measures/measurePaths.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Column key → the kind of person data it holds (subject, name, email, …). */
export type PersonalKinds = Record<string, string>;

/**
 * The person columns of a table: its subject fields, and on a raw table also the columns whose name says person,
 * unless a person decided such a column is not personal (`notPersonal`, the register's "Not personal").
 */
export function personalColumnsOf(table: unknown, o: { names?: boolean } = {}): PersonalKinds {
    if (!isObject(table)) return {};
    const out: PersonalKinds = {};
    const names = o.names ?? isLayerTable(table);
    if (names) {
        const { kindFromName } = nodeRequire('../../core/privacy/personalColumns') as { kindFromName: (f: unknown) => string | null };
        const decided = new Set(Array.isArray(table.notPersonal) ? table.notPersonal : []);
        for (const f of Array.isArray(table.fields) ? table.fields : []) {
            if (!isObject(f) || typeof f.key !== 'string' || decided.has(f.key)) continue;
            const kind = kindFromName(f);
            if (kind) out[f.key] = kind;
        }
    }
    for (const k of Array.isArray(table.subjectFields) ? table.subjectFields : []) if (typeof k === 'string') out[k] = 'subject';
    return out;
}

/**
 * The columns of a raw table an erasure request looks for a person in: every column the register shows as
 * personal, marked (its subject fields) or recognised by its name, unless a person decided it is not personal.
 */
export function searchFieldsOf(table: unknown): string[] {
    if (!isObject(table)) return [];
    const marked = Array.isArray(table.subjectFields) ? table.subjectFields.filter((k): k is string => typeof k === 'string') : [];
    return [...new Set([...marked, ...Object.keys(personalColumnsOf(table, { names: true }))])];
}

/** Aggregate functions that answer how many, never a value of the column. */
export const COUNTS: ReadonlySet<string> = new Set(['count', 'count_distinct', 'countDistinct']);

/** How deep a derived field is followed through other tables (a lookup of a lookup of …). */
const MAX_HOPS = 3;

const fieldsOf = (table: Obj): Obj[] => (Array.isArray(table.fields) ? table.fields.filter(isObject) : []);

/** The kind of person value a lookup or a rollup of `table` reads from another table, or null. */
function linkedKind(model: unknown, table: Obj, f: Obj, hops: number): string | null {
    if (f.type === 'lookup' && isObject(f.lookup)) {
        const target = relationTarget(model, table, f.lookup.relation);
        return target ? personalFieldsOf(model, target, hops - 1)[String(f.lookup.field)] ?? null : null;
    }
    if (f.type === 'rollup' && isObject(f.rollup)) {
        const r = f.rollup;
        if (COUNTS.has(String(r.fn)) || typeof r.field !== 'string') return null;
        const child = tableOf(model, r.table);
        return child ? personalFieldsOf(model, child, hops - 1)[r.field] ?? null : null;
    }
    return null;
}

const isWordCode = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;

/** The words of a rule's own text (its source, condition, formula, expression or code), in lower case. */
function ruleWords(rule: Obj): Set<string> {
    const words = new Set<string>();
    for (const [k, v] of Object.entries(rule)) {
        if (k === 'id' || k === 'kind' || k === 'target' || k === 'targets') continue;
        const text = `${typeof v === 'string' ? v : JSON.stringify(v ?? '')} `;
        let start = -1;
        for (let i = 0; i < text.length; i += 1) {
            const word = isWordCode(text.charCodeAt(i));
            if (word && start < 0) start = i;
            if (!word && start >= 0) { words.add(text.slice(start, i).toLowerCase()); start = -1; }
        }
    }
    return words;
}

/** The kind of person value a derive rule reads (by its source field, or a field its text names), or null. */
function ruleKind(rule: Obj, known: PersonalKinds): string | null {
    if (typeof rule.from === 'string' && known[rule.from]) return known[rule.from];
    const words = ruleWords(rule);
    for (const [key, kind] of Object.entries(known)) if (words.has(key.toLowerCase())) return kind;
    return null;
}

/** The kind of person value a computed field's expression reads on its own row, or null. */
function computedKind(table: Obj, f: Obj, known: PersonalKinds): string | null {
    if (f.type !== 'computed' || !isObject(f.computed)) return null;
    for (const k of referencedKeys(f.computed.expr, table as never)) if (known[k]) return known[k];
    return null;
}

/** Computed fields and derive rules of one row, until nothing new is found. */
function sameRowKinds(table: Obj, out: PersonalKinds): void {
    const fields = fieldsOf(table);
    const rules = rulesOf(table as never) as unknown as Obj[];
    for (let round = 0; round <= fields.length; round += 1) {
        let grew = false;
        const mark = (key: unknown, kind: string | null): void => {
            if (typeof key !== 'string' || !kind || out[key]) return;
            out[key] = kind;
            grew = true;
        };
        for (const f of fields) mark(f.key, computedKind(table, f, out));
        for (const rule of rules) {
            const kind = ruleKind(rule, out);
            for (const t of ruleTargetKeys(rule)) mark(t, kind);
        }
        if (!grew) return;
    }
}

/** The fields of `table` that another table's details set fills from a personal field of its own row. */
function detailsKinds(model: unknown, table: Obj, hops: number): PersonalKinds {
    const out: PersonalKinds = {};
    for (const parent of tablesOf(model)) {
        const sets = detailsSetsOf(parent as never).filter((s) => s.destination.table === table.id || s.destination.table === table.key);
        if (!sets.length) continue;
        const known = personalFieldsOf(model, parent, hops - 1);
        for (const rule of sets.flatMap((s) => s.rules as unknown as Obj[])) {
            const kind = ruleKind(rule, known);
            if (kind) for (const t of ruleTargetKeys(rule)) out[t] ??= kind;
        }
    }
    return out;
}

/** How deep computedColumn follows a column through the model tables under it. */
const MAX_CHAIN = 16;

/**
 * Whether a recipe column's value was made by a formula (Column.computed): in its own recipe, or in a
 * model table under it that it reads the column of, through the whole chain.
 */
export function computedColumn(model: unknown, col: Column, depth = MAX_CHAIN): boolean {
    if (col.computed) return true;
    if (depth <= 0) return false;
    return col.reads.some((r) => {
        const input = tableOf(model, r.table);
        if (!input || !isModelTable(input)) return false;
        const below = planRecipe(model, input).output.find((c) => c.key === r.field);
        return !!below && computedColumn(model, below, depth - 1);
    });
}

/**
 * The columns of a model table that carry a person's value: a recipe column (an alias, a derived
 * column, a group key, an aggregate, after any number of steps) whose lineage (`reads`,
 * queryCompilerRecipe.mts) reads a personal field of an input table.
 */
function lineageKinds(model: unknown, table: Obj, hops: number): PersonalKinds {
    if (!isModelTable(table)) return {};
    const out: PersonalKinds = {};
    const inputs = new Map<string, PersonalKinds>();
    const kindsOf = (id: string): PersonalKinds => {
        if (!inputs.has(id)) inputs.set(id, personalFieldsOf(model, tableOf(model, id), hops - 1));
        return inputs.get(id) as PersonalKinds;
    };
    // Through every model table under it to the tables at the root (recipeRoots), so a chain of any
    // length keeps a person's value personal. A count carries none (it answers how many), unless what
    // it counts was computed: a formula can make a count answer whether a person's value is there.
    const roots = recipeRoots(model, table);
    for (const col of planRecipe(model, table).output) {
        if (COUNTS.has(String(col.agg ?? '')) && !computedColumn(model, col)) continue;
        const kind = (roots.reads.get(col.key) ?? []).map((r) => kindsOf(r.table)[r.field]).find((k) => typeof k === 'string');
        if (kind) out[col.key] = kind;
    }
    return out;
}

/**
 * The fields of a table that hold or carry a person's value: its person columns (personalColumnsOf)
 * and every field whose value comes from one (the header).
 */
export function personalFieldsOf(model: unknown, table: unknown, hops = MAX_HOPS): PersonalKinds {
    if (!isObject(table)) return {};
    const out: PersonalKinds = withoutDecided(model, table, personalColumnsOf(table));
    if (hops > 0) {
        for (const [k, kind] of Object.entries(lineageKinds(model, table, hops))) out[k] ??= kind;
        for (const f of fieldsOf(table)) {
            const kind = typeof f.key === 'string' && !out[f.key] ? linkedKind(model, table, f, hops) : null;
            if (kind) out[f.key as string] = kind;
        }
        for (const [k, kind] of Object.entries(detailsKinds(model, table, hops))) out[k] ??= kind;
    }
    sameRowKinds(table, out);
    return out;
}

/**
 * A model table's columns that are personal only by their name, without those made from columns a person
 * decided are not personal at the table they come from: that decision travels like a mark does.
 */
function withoutDecided(model: unknown, table: Obj, kinds: PersonalKinds): PersonalKinds {
    if (!isModelTable(table)) return kinds;
    const subjects = new Set(Array.isArray(table.subjectFields) ? table.subjectFields : []);
    const roots = recipeRoots(model, table);
    const decided = (id: string, field: string): boolean => {
        const input = tableOf(model, id);
        return !!input && Array.isArray(input.notPersonal) && input.notPersonal.includes(field);
    };
    const out: PersonalKinds = {};
    for (const [key, kind] of Object.entries(kinds)) {
        const reads = roots.reads.get(key) ?? [];
        if (!subjects.has(key) && reads.length && reads.every((r) => decided(r.table, r.field))) continue;
        out[key] = kind;
    }
    return out;
}

export const tablesOf = (model: unknown): Obj[] => (isObject(model) && Array.isArray(model.tables) ? model.tables.filter(isObject) : []);

/** A table of the draft's model by id or key. */
export function tableOf(model: unknown, ref: unknown): Obj | null {
    if (typeof ref !== 'string' || !ref) return null;
    return tablesOf(model).find((t) => t.id === ref || t.key === ref) ?? null;
}

/** The subject field keys of every table of the model (a measure's groups may reach any of them). */
export function subjectKeysOf(model: unknown): PersonalKinds {
    const out: PersonalKinds = {};
    for (const t of tablesOf(model)) Object.assign(out, personalColumnsOf(t, { names: false }));
    return out;
}

/** The person columns among the group columns of a measure answer: the last step of their path is a subject field. */
export function measureGroupKinds(model: unknown, columns: readonly Obj[], measureKeys: ReadonlySet<string>): PersonalKinds {
    const subjects = subjectKeysOf(model);
    const out: PersonalKinds = {};
    for (const c of columns) {
        const key = typeof c.key === 'string' ? c.key : '';
        if (!key || measureKeys.has(key) || c.kind === 'measure') continue;
        const path = typeof c.path === 'string' ? c.path : key;
        const last = path.split('.').pop() || path;
        if (Object.hasOwn(subjects, last) || Object.hasOwn(subjects, key)) out[key] = 'subject';
    }
    return out;
}

/** The fields of a relation of `table`: the table it points at, or null. */
export function relationTarget(model: unknown, table: Obj, fieldKey: unknown): Obj | null {
    const field = (Array.isArray(table.fields) ? table.fields.filter(isObject) : []).find((f) => f.key === fieldKey);
    const rel = field && isObject(field.relation) ? field.relation : null;
    return rel ? tableOf(model, rel.table) : null;
}

/** A group of a dataset on a personal field: its output key and the kind, or null. */
function groupKind(model: unknown, table: Obj, own: PersonalKinds, g: Obj): [string, string] | null {
    const via = g.relatedField !== undefined && g.relatedField !== null;
    const target = via ? relationTarget(model, table, g.field) : null;
    const kind = via ? (target ? personalFieldsOf(model, target)[String(g.relatedField)] : undefined) : own[String(g.field)];
    if (!kind) return null;
    if (typeof g.as === 'string' && g.as) return [g.as, kind];
    const name = via ? `${String(g.field)}_${String(g.relatedField)}` : String(g.field);
    const binned = g.binWidth !== undefined && g.binWidth !== null;
    return [`${name}${g.bucket ? `_${String(g.bucket)}` : binned ? '_bin' : ''}`, kind];
}

/** An aggregate of a dataset over a personal field that answers one of its values: its output key and the kind, or null. */
function aggregateKind(own: PersonalKinds, a: Obj): [string, string] | null {
    const fn = String(a.fn ?? '');
    const kind = typeof a.field === 'string' ? own[a.field] : undefined;
    if (!kind || COUNTS.has(fn)) return null;
    return [typeof a.as === 'string' && a.as ? a.as : `${fn}_${String(a.field)}`, kind];
}

/**
 * The output keys of an aggregate descriptor over `table` (a saved dataset) that carry a person's
 * value, named as the compiler names them (queryCompilerAggregate.mts): a group on a personal field,
 * bucketed or binned or reached through a relation to a personal field of the related table, and
 * any aggregate but a count over a personal field.
 */
export function descriptorPersonalKinds(model: unknown, table: Obj, descriptor: unknown): PersonalKinds {
    const d = isObject(descriptor) ? descriptor : {};
    const own = personalFieldsOf(model, table);
    const groups = Array.isArray(d.groupBy) ? d.groupBy.filter(isObject).map((g) => groupKind(model, table, own, g)) : [];
    const aggregates = Array.isArray(d.aggregates) ? d.aggregates.filter(isObject).map((x) => aggregateKind(own, x)) : [];
    const found = [...groups, ...aggregates].filter((x): x is [string, string] => x !== null);
    return { ...own, ...Object.fromEntries(found) };
}

/** The measure query a tool was given: app_query_measures takes it as is, a dataset as its descriptor or query. */
export const queryOf = (args: unknown): Obj => (isObject(args) && isObject(args.descriptor) ? args.descriptor
    : isObject(args) && isObject(args.query) ? args.query : (isObject(args) ? args : {}));

/** A `by` group of a measure query on a personal field: its alias and the kind, or null. */
function byKind(model: unknown, fact: Obj | null, subjects: PersonalKinds, e: Obj): [string, string] | null {
    const path = e.date ?? e.path ?? e.field;
    if (typeof path !== 'string' || !path) return null;
    const alias = typeof e.as === 'string' ? e.as : (e.date !== undefined ? `${path}_${String(e.level)}` : path.split('.').join('_'));
    const walked = fact ? walkPath(model as MeasureModel, fact as MeasureTable, path, ANY_HOPS) : null;
    if (walked && !('error' in walked)) {
        const kind = personalFieldsOf(model, walked.table)[String(walked.field.key)];
        return kind ? [alias, kind] : null;
    }
    return Object.hasOwn(subjects, path.split('.').pop() || path) ? [alias, 'subject'] : null;
}

/**
 * The output keys of a measure query that carry a person's value: a `by` group whose path, walked
 * from the measure's own table to the field it ends on (measurePaths.mts), is a personal field of
 * that table, under the alias the compiler gives it (measureCompiler.mts byColumn).
 */
export function measureQueryKinds(model: unknown, args: unknown): PersonalKinds {
    const q = queryOf(args);
    const keys = Array.isArray(q.measures) ? q.measures.filter((m): m is string => typeof m === 'string') : [];
    const measures = isObject(model) && Array.isArray(model.measures) ? model.measures.filter(isObject) : [];
    const first = measures.find((m) => keys.includes(String(m.key)));
    const fact = first ? tableOf(model, first.table) : null;
    const subjects = subjectKeysOf(model);
    const found = (Array.isArray(q.by) ? q.by.filter(isObject) : []).map((e) => byKind(model, fact, subjects, e)).filter((x): x is [string, string] => x !== null);
    return Object.fromEntries(found);
}
