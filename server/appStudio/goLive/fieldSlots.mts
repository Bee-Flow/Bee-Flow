/**
 * THE PLACES A DEFINITION OR A DATA MODEL NAMES A FIELD BY ITS KEY, as slots: each says which table
 * and which field it names, and writes another key there. ./fieldRefs.mts reads them (what the
 * go-live check and the change route find) and ./definitionSwitch.mts writes them (what the switch
 * of a field change moves): what is found is what moves.
 *
 *   a binding of a table   filter clauses (also inside any/all/not groups, `otherField`, a
 *                          `<relation>.<field>` path), sort (a list or one object) and orderBy,
 *                          `field`, `fields`, search.fields, the head of a record binding's `path`,
 *                          expand (the relation field, and `pick` on the related table), an
 *                          aggregate's groupBy (with relatedField on the related table) and aggregates
 *   a measures binding     by (a path, a date) and filters (a field or a path), on the table of the
 *                          measures it reads
 *   a component's props    what its spec declares as naming a field of one of its bindings
 *                          (./fieldProps.mts), and a column that reads an expanded related row
 *   a step on a table      the keys of the values it writes, its filter; an AI step's writeTo
 *                          (mapping, constants, upsertOn, upsertKey, replaceWhere)
 *   a measure of the model agg.field, orderBy, per, dateField, where; a path crosses relations, so a
 *                          measure of another table can read the field too
 *
 * A component bound to an AGGREGATE names the columns of its answer, not fields: a chart's xKey is
 * the alias of a groupBy entry. Those are alias slots: not a read of a field, renamed only with the
 * groupBy or aggregates entry they come from (entryAliases before and after the field moved).
 * Pure.
 */

import { createRequire } from 'node:module';
import { forEachFilterClause } from '../../shared/expr/filterGroups.mjs';
import { BINDING_KINDS, fieldOf, indexTables, isObject, listOf, tableKeyOf, textOf } from './defWalk.mts';
import type { ModelTable, Obj, TableIndex } from './defWalk.mts';
import { propRefsOf } from './fieldProps.mts';
import { expandAlias, groupByAlias } from '../../core/dataEngine/outputAliases.mts';
import { measureEntryKey } from '../../core/dataEngine/measures/measureEntry.mts';
import type { PropRef } from './fieldProps.mts';

const nodeRequire = createRequire(import.meta.url);

export type SlotVia = 'binding' | 'column' | 'prop' | 'step' | 'measure';
export type Slot = { table: ModelTable; field: string; via: SlotVia; path: string; set: (key: string) => void };
/** An output column of an aggregate binding that a place names (a chart's xKey, a sort on a count). */
export type AliasSlot = { binding: Obj; name: string; path: string; set: (name: string) => void };
export type Slots = { fields: Slot[]; aliases: AliasSlot[] };

/** The tables of a model by id and key, and the table of each measure by its key and id. */
export type SlotModel = { tables: TableIndex; measureTables: Map<string, ModelTable> };

export function slotModel(model: unknown): SlotModel {
    const tables = indexTables(model);
    const measureTables = new Map<string, ModelTable>();
    for (const m of isObject(model) ? listOf(model.measures) : []) {
        const t = isObject(m) ? tables.byRef.get(textOf(m.table)) : undefined;
        if (!t || !isObject(m)) continue;
        for (const ref of [textOf(m.key), textOf(m.id)]) if (ref) measureTables.set(ref, t);
    }
    return { tables, measureTables };
}

/** Whether a slot names `table` (by id or key). */
export const slotOnTable = (s: { table: ModelTable }, tableId: string, tableKey: string): boolean => textOf(s.table.id) === tableId || tableKeyOf(s.table) === tableKey;

const vocabulary = () => nodeRequire('../../core/dataEngine/dataModel/vocabulary') as { EXPAND_LABEL_KEY: string };

function relationTarget(m: SlotModel, table: ModelTable, ref: string): ModelTable | null {
    const f = fieldOf(table, ref);
    const rel = f && isObject(f.relation) ? f.relation : null;
    return rel && typeof rel.table === 'string' ? m.tables.byRef.get(rel.table) ?? null : null;
}

type Box = { read: () => string; write: (v: string) => void };
const boxOf = (o: Obj, k: string): Box => ({ read: () => textOf(o[k]), write: (v) => { o[k] = v; } });

/** A field, or a path of relation fields that ends in one (`customer.region`): a slot per name on its own table. */
function pathSlots(m: SlotModel, start: ModelTable, box: Box, via: SlotVia, path: string): Slot[] {
    const names = box.read().split('.');
    const out: Slot[] = [];
    let table: ModelTable | null = start;
    for (let i = 0; i < names.length && table; i += 1) {
        const at = i;
        if (names[i]) out.push({ table, field: names[i], via, path, set: (k) => { const now = box.read().split('.'); now[at] = k; box.write(now.join('.')); } });
        table = i < names.length - 1 ? relationTarget(m, table, names[i]) : null;
    }
    return out;
}

const one = (table: ModelTable | null, o: Obj, k: string, via: SlotVia, path: string): Slot[] => (
    table && textOf(o[k]) ? [{ table, field: textOf(o[k]), via, path, set: (v) => { o[k] = v; } }] : []
);

function stringList(table: ModelTable | null, list: unknown, via: SlotVia, path: string): Slot[] {
    if (!table || !Array.isArray(list)) return [];
    const arr = list;
    return arr.flatMap((v, i) => (typeof v === 'string' && v ? [{ table, field: v, via, path: `${path}[${i}]`, set: (k: string) => { arr[i] = k; } }] : []));
}

/** The keys of an object of values (a step's values, a writeTo's mapping): a rename keeps their order. */
function keySlots(table: ModelTable, owner: Obj, prop: string, via: SlotVia, path: string): Slot[] {
    const obj = owner[prop];
    if (!isObject(obj)) return [];
    return Object.keys(obj).map((key) => ({
        table, field: key, via, path: `${path}.${key}`,
        set: (k: string) => {
            const next: Obj = {};
            for (const [x, v] of Object.entries(isObject(owner[prop]) ? owner[prop] as Obj : {})) next[x === key ? k : x] = v;
            owner[prop] = next;
        },
    }));
}

/** One filter clause: `field` or a measure's `path` (both may cross a relation), and `otherField`. */
function clauseSlots(m: SlotModel, table: ModelTable, clause: unknown, via: SlotVia, at: string): Slot[] {
    if (!isObject(clause)) return [];
    const out: Slot[] = [];
    for (const k of ['field', 'path']) if (textOf(clause[k])) out.push(...pathSlots(m, table, boxOf(clause, k), via, `${at}.${k}`));
    return [...out, ...one(table, clause, 'otherField', via, `${at}.otherField`)];
}

/** Every clause of a filter list, inside any/all/not groups too. */
function filterSlots(m: SlotModel, table: ModelTable, list: unknown, via: SlotVia, path: string): Slot[] {
    const out: Slot[] = [];
    forEachFilterClause(list, (clause: unknown, at: string) => { out.push(...clauseSlots(m, table, clause, via, `${path}${at}`)); });
    return out;
}

/** The output column of each groupBy and aggregates entry of an aggregate binding, in order (null: none). */
export function entryAliases(b: Obj): Array<string | null> {
    const groups = listOf(b.groupBy).map((g) => (isObject(g) ? groupByAlias(g) : null));
    const aggs = listOf(b.aggregates).map((a) => {
        if (!isObject(a)) return null;
        if (textOf(a.as)) return textOf(a.as);
        return typeof a.fn === 'string' ? `${a.fn}_${textOf(a.field) && a.field !== '*' ? textOf(a.field) : 'all'}` : null;
    });
    return [...groups, ...aggs];
}

function sortSlots(table: ModelTable, b: Obj, aliases: Set<string>, path: string): Slots {
    const out: Slots = { fields: [], aliases: [] };
    const lists: Array<[string, unknown[]]> = [['sort', Array.isArray(b.sort) ? b.sort : (isObject(b.sort) ? [b.sort] : [])], ['orderBy', listOf(b.orderBy)]];
    for (const [key, list] of lists) {
        list.forEach((e, i) => {
            if (!isObject(e) || !textOf(e.field)) return;
            const at = Array.isArray(b[key]) ? `${path}.${key}[${i}].field` : `${path}.${key}.field`;
            if (aliases.has(textOf(e.field))) out.aliases.push({ binding: b, name: textOf(e.field), path: at, set: (v) => { e.field = v; } });
            else out.fields.push(...one(table, e, 'field', 'binding', at));
        });
    }
    return out;
}

function expandSlots(m: SlotModel, table: ModelTable, b: Obj, path: string): Slot[] {
    const out: Slot[] = [];
    listOf(b.expand).forEach((e, i) => {
        if (!isObject(e)) return;
        out.push(...one(table, e, 'field', 'binding', `${path}.expand[${i}].field`));
        const target = textOf(e.field) ? relationTarget(m, table, textOf(e.field)) : null;
        out.push(...stringList(target, e.pick, 'binding', `${path}.expand[${i}].pick`));
    });
    return out;
}

function aggregateSlots(m: SlotModel, table: ModelTable, b: Obj, path: string): Slot[] {
    const out: Slot[] = [];
    listOf(b.groupBy).forEach((g, i) => {
        if (!isObject(g)) return;
        out.push(...one(table, g, 'field', 'binding', `${path}.groupBy[${i}].field`));
        const target = textOf(g.field) && textOf(g.relatedField) ? relationTarget(m, table, textOf(g.field)) : null;
        out.push(...one(target, g, 'relatedField', 'binding', `${path}.groupBy[${i}].relatedField`));
    });
    listOf(b.aggregates).forEach((a, i) => { if (isObject(a) && a.field !== '*') out.push(...one(table, a, 'field', 'binding', `${path}.aggregates[${i}].field`)); });
    return out;
}

/** The head of a record binding's path (`amount` of `amount.currency` or `lines[0]`). */
function recordPathSlots(table: ModelTable, b: Obj, path: string): Slot[] {
    const p = textOf(b.path);
    const ends = [p.indexOf('.'), p.indexOf('[')].filter((i) => i >= 0);
    const cut = ends.length ? Math.min(...ends) : p.length;
    if (!cut) return [];
    return [{ table, field: p.slice(0, cut), via: 'binding', path: `${path}.path`, set: (k) => { b.path = k + textOf(b.path).slice(cut); } }];
}

/** `pick.column` of a binding: an output column of an aggregate, a field of a list of records. */
function pickSlots(table: ModelTable, b: Obj, path: string): Slots {
    const pick = isObject(b.pick) ? b.pick : null;
    if (!pick || !textOf(pick.column)) return { fields: [], aliases: [] };
    if (b.kind !== 'aggregate') return { fields: one(table, pick, 'column', 'binding', `${path}.pick.column`), aliases: [] };
    return { fields: [], aliases: [{ binding: b, name: textOf(pick.column), path: `${path}.pick.column`, set: (v) => { pick.column = v; } }] };
}

function tableBindingSlots(m: SlotModel, b: Obj, path: string): Slots {
    const table = m.tables.byRef.get(textOf(b.tableId));
    if (!table) return { fields: [], aliases: [] };
    const aggregate = b.kind === 'aggregate';
    const aliases = new Set(aggregate ? entryAliases(b).filter((a): a is string => !!a) : []);
    const filterKey = Array.isArray(b.filter) ? 'filter' : 'filters';
    const sorts = sortSlots(table, b, aliases, path);
    const pick = pickSlots(table, b, path);
    const groupFilter: AliasSlot[] = listOf(b.groupFilter).flatMap((f, i) => (isObject(f) && textOf(f.field)
        ? [{ binding: b, name: textOf(f.field), path: `${path}.groupFilter[${i}].field`, set: (v: string) => { f.field = v; } }] : []));
    const fields = [
        ...filterSlots(m, table, b[filterKey], 'binding', `${path}.${filterKey}`), ...sorts.fields, ...pick.fields,
        ...one(table, b, 'field', 'binding', `${path}.field`), ...stringList(table, b.fields, 'binding', `${path}.fields`),
        ...(isObject(b.search) ? stringList(table, b.search.fields, 'binding', `${path}.search.fields`) : []),
        ...(b.kind === 'record' ? recordPathSlots(table, b, path) : []),
        ...expandSlots(m, table, b, path),
        ...(aggregate ? aggregateSlots(m, table, b, path) : []),
    ];
    return { fields, aliases: [...sorts.aliases, ...pick.aliases, ...groupFilter] };
}

const firstName = (v: string): string => v.split('.')[0];

/** The tables of the measures a measures binding reads; a name is read on those where its first part is a field. */
function measureBindingSlots(m: SlotModel, b: Obj, path: string): Slot[] {
    const tables = [...new Set(listOf(b.measures).map((e) => m.measureTables.get(measureEntryKey(e) ?? '')).filter((t): t is ModelTable => !!t))];
    if (!tables.length) return [];
    const on = (name: string): ModelTable[] => {
        const fit = tables.filter((t) => fieldOf(t, firstName(name)));
        return fit.length ? fit : [tables[0]];
    };
    const out: Slot[] = [];
    listOf(b.by).forEach((e, i) => {
        if (!isObject(e)) return;
        for (const t of textOf(e.path) ? on(textOf(e.path)) : []) out.push(...pathSlots(m, t, boxOf(e, 'path'), 'binding', `${path}.by[${i}].path`));
        for (const t of textOf(e.date) ? on(textOf(e.date)) : []) out.push(...one(t, e, 'date', 'binding', `${path}.by[${i}].date`));
    });
    listOf(b.filters).forEach((f, i) => {
        const name = isObject(f) ? textOf(f.path) || textOf(f.field) : '';
        for (const t of name ? on(name) : []) out.push(...clauseSlots(m, t, f, 'binding', `${path}.filters[${i}]`));
    });
    return out;
}

const isTableBinding = (v: Obj): boolean => BINDING_KINDS.has(String(v.kind)) && typeof v.tableId === 'string';
const isMeasuresBinding = (v: Obj): boolean => v.kind === 'measures' && Array.isArray(v.measures);

/** Every binding of a table or of measures under a node's props, at any depth (a code component's values and queries); not inside a formula. */
export function dataBindingsIn(value: unknown, path = 'props', out: Array<{ binding: Obj; path: string }> = []): Array<{ binding: Obj; path: string }> {
    if (Array.isArray(value)) { value.forEach((v, i) => dataBindingsIn(v, `${path}[${i}]`, out)); return out; }
    if (!isObject(value) || value.kind === 'formula') return out;
    if (isTableBinding(value) || isMeasuresBinding(value)) { out.push({ binding: value, path }); return out; }
    for (const [k, v] of Object.entries(value)) dataBindingsIn(v, `${path}.${k}`, out);
    return out;
}

/** What a field-naming prop reads from: the table of its binding, or the answer of an aggregate. */
type Source = { table: ModelTable; binding: Obj | null; aggregate: boolean };

function sourceOf(m: SlotModel, props: Obj, name: string): Source | null {
    if (name === '@tableId') {
        const table = m.tables.byRef.get(textOf(props.tableId));
        return table ? { table, binding: null, aggregate: false } : null;
    }
    const b = props[name];
    if (!isObject(b) || !isTableBinding(b)) return null;
    const table = m.tables.byRef.get(textOf(b.tableId));
    return table ? { table, binding: b, aggregate: b.kind === 'aggregate' } : null;
}

/** The sources of a prop: all of an explicit list, else the first main binding the node has. */
function sourcesOfRef(m: SlotModel, props: Obj, ref: PropRef): Source[] {
    if (ref.all) return ref.sources.map((s) => sourceOf(m, props, s)).filter((s): s is Source => !!s);
    const present = ref.sources.find((s) => isObject(props[s]) && typeof (props[s] as Obj).kind === 'string');
    const s = present ? sourceOf(m, props, present) : null;
    return s ? [s] : [];
}

/** A field-naming prop on a list of records: a field, an expanded related row (`customer_record.name`), or a computed column's own name. */
function namedFieldSlots(m: SlotModel, src: Source, ref: PropRef): Slot[] {
    const via: SlotVia = ref.path.startsWith('props.columns[') ? 'column' : 'prop';
    const expands = src.binding ? listOf(src.binding.expand).filter(isObject) : [];
    if (expands.some((e) => expandAlias(e) === ref.value)) return [];
    const dot = ref.value.indexOf('.');
    if (dot > 0) {
        const head = ref.value.slice(0, dot);
        const tail = ref.value.slice(dot + 1);
        const e = expands.find((x) => expandAlias(x) === head);
        const target = e ? relationTarget(m, src.table, textOf(e.field)) : null;
        if (!target || !tail || tail === vocabulary().EXPAND_LABEL_KEY) return [];
        return [{ table: target, field: tail, via, path: ref.path, set: (k) => ref.set(`${head}.${k}`) }];
    }
    if ((ref.computed || ref.optionalDefault) && !fieldOf(src.table, ref.value)) return [];
    return [{ table: src.table, field: ref.value, via, path: ref.path, set: ref.set }];
}

function namedSlots(m: SlotModel, type: string, props: Obj): Slots {
    const out: Slots = { fields: [], aliases: [] };
    for (const ref of propRefsOf(type, props)) {
        for (const src of sourcesOfRef(m, props, ref)) {
            if (src.aggregate && src.binding) out.aliases.push({ binding: src.binding, name: ref.value, path: ref.path, set: ref.set });
            else out.fields.push(...namedFieldSlots(m, src, ref));
        }
    }
    return out;
}

/** Every slot of a node: its bindings and the props that name a field (see the header). */
export function nodeSlots(m: SlotModel, node: Obj): Slots {
    const props = isObject(node.props) ? node.props : {};
    const out: Slots = { fields: [], aliases: [] };
    for (const { binding, path } of dataBindingsIn(props)) {
        const s = isMeasuresBinding(binding) ? { fields: measureBindingSlots(m, binding, path), aliases: [] } : tableBindingSlots(m, binding, path);
        out.fields.push(...s.fields);
        out.aliases.push(...s.aliases);
    }
    const named = namedSlots(m, textOf(node.type), props);
    out.fields.push(...named.fields);
    out.aliases.push(...named.aliases);
    return out;
}

/** An AI step's writeTo: the columns it maps and stamps, its upsert key, the rows it replaces. */
function writeToSlots(m: SlotModel, w: Obj, path: string): Slot[] {
    const table = m.tables.byRef.get(textOf(w.tableId));
    if (!table) return [];
    return [
        ...keySlots(table, w, 'mapping', 'step', `${path}.mapping`), ...keySlots(table, w, 'constants', 'step', `${path}.constants`),
        ...one(table, w, 'upsertOn', 'step', `${path}.upsertOn`), ...stringList(table, w.upsertKey, 'step', `${path}.upsertKey`),
        ...filterSlots(m, table, w.replaceWhere, 'step', `${path}.replaceWhere`),
    ];
}

/** The slots of one step (its child steps are walked on their own). */
export function stepSlots(m: SlotModel, step: Obj, path: string): Slot[] {
    const out: Slot[] = [];
    const table = m.tables.byRef.get(textOf(step.tableId));
    if (table) out.push(...keySlots(table, step, 'values', 'step', `${path}.values`), ...filterSlots(m, table, step.filter, 'step', `${path}.filter`));
    for (const [k, v] of Object.entries(step)) if (isObject(v) && typeof v.tableId === 'string' && isObject(v.mapping)) out.push(...writeToSlots(m, v, `${path}.${k}`));
    return out;
}

/** The slots of one measure of the model (its row expression is read by name: ./definitionSwitch.mts switchRowExpr). */
export function measureSlots(m: SlotModel, measure: Obj, path: string): Slot[] {
    const table = m.tables.byRef.get(textOf(measure.table));
    if (!table) return [];
    const agg = isObject(measure.agg) ? measure.agg : {};
    const out = [
        ...one(table, agg, 'field', 'measure', `${path}.agg.field`), ...one(table, agg, 'orderBy', 'measure', `${path}.agg.orderBy`),
        ...one(table, measure, 'dateField', 'measure', `${path}.dateField`),
    ];
    if (typeof agg.per === 'string') out.push(...pathSlots(m, table, boxOf(agg, 'per'), 'measure', `${path}.agg.per`));
    const per = Array.isArray(agg.per) ? agg.per : [];
    per.forEach((p, i) => { if (typeof p === 'string') out.push(...pathSlots(m, table, { read: () => textOf(per[i]), write: (v) => { per[i] = v; } }, 'measure', `${path}.agg.per[${i}]`)); });
    out.push(...filterSlots(m, table, measure.where, 'measure', `${path}.where`));
    return out;
}
