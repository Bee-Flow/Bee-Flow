/**
 * App Studio data model: a link from a model table, a field of `type: "relation"` on a table with
 * `layer: "model"`. Silent for a model without one. A link holds the business key of the row it
 * points at, not that row's id (a model table is rebuilt whole, and its rows keep their keys):
 *
 *   relation.table  a table of this app with its own rows that a measure may read: another model
 *                   table or an app table (no raw or linked table)
 *   relation.on     the field of that table whose value the link holds; a stored field. A key
 *                   that repeats there is allowed and reported by the link check
 *                   (warehouse/modelLinks.mts); a measure then reads one row per key
 *                   (core/dataEngine/measures/measurePaths.mts)
 *   relation.fk     false: no foreign key, since a refresh replaces the table whole and a key may
 *                   find no row (those rows are the Unknown member of a split). The canonicalizer
 *                   writes it
 *   no many relation and no onDelete rule: nothing deletes rows of a model table
 *
 * The link column comes from the recipe like every field: a text or number column.
 * `relation.on` on a table that is not a model table is refused: an app table's relation holds an id.
 */

import { isModelTable, isRawTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const fieldsOf = (t: Obj): Obj[] => (Array.isArray(t.fields) ? t.fields.filter(isObject) : []);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);

const COLUMNLESS = new Set(['lookup', 'rollup', 'computed']);
const LINK_WORDS = new Set(['table', 'on', 'fk']);

/** The table a link points at, by id or key. */
export function linkTarget(model: unknown, rel: Obj): Obj | null {
    return tablesOf(model).find((t) => t.id === rel.table || t.key === rel.table) ?? null;
}

function targetErrors(model: unknown, rel: Obj, fw: string): string[] {
    const target = linkTarget(model, rel);
    if (!target) return [`${fw}.relation.table points at no table of this app`];
    if (isRawTable(target) || (target.source !== undefined && target.source !== null)) {
        return [`${fw}: a link from a model table points at a model table or an app table, not at "${String(target.key)}" (raw or linked rows)`];
    }
    if (typeof rel.on !== 'string' || !rel.on) return [`${fw}.relation.on must name the field of "${String(target.key)}" whose value the link holds`];
    const on = fieldsOf(target).find((f) => f.key === rel.on);
    if (!on || COLUMNLESS.has(String(on.type)) || (on.type === 'relation' && isObject(on.relation) && on.relation.many === true)) {
        return [`${fw}.relation.on "${rel.on}" is no stored field of "${String(target.key)}"`];
    }
    return [];
}

/** The errors of one link field of a model table. */
function linkErrors(model: unknown, field: Obj, fw: string): string[] {
    const rel = field.relation;
    if (!isObject(rel)) return [`${fw} (relation) requires relation { table, on }`];
    const out: string[] = [];
    const extra = Object.keys(rel).filter((k) => !LINK_WORDS.has(k));
    if (extra.length) out.push(`${fw}.relation has ${extra.join(', ')}: a link from a model table is { table, on } only (no many relation, no onDelete)`);
    if (rel.fk !== false) out.push(`${fw}.relation.fk must be false: a link from a model table holds no foreign key`);
    return [...out, ...targetErrors(model, rel, fw)];
}

/** The errors of the links of `table` (a model table), and of `relation.on` on any other table. */
export function modelLinkErrors(model: unknown, table: Obj, where: string): string[] {
    const out: string[] = [];
    fieldsOf(table).forEach((f, i) => {
        if (f.type !== 'relation') return;
        const fw = `${where}.fields[${i}]`;
        if (isModelTable(table)) out.push(...linkErrors(model, f, fw));
        else if (isObject(f.relation) && f.relation.on !== undefined) out.push(`${fw}.relation.on is only for a link from a model table: a relation of this table holds the id of a row`);
    });
    return out;
}
