/**
 * Reads through a relation in app_query_data, and the AI model. aiDataPayload.mts masks the person
 * columns of the table a tool reads; a relation reaches into ANOTHER table, so its values need the
 * rules of that table:
 *
 *   - a relation into a raw table (a `layer` table) is refused, for `expand` as well as for a filter
 *     or a sort on `<relation>.<field>`: a filter answers yes or no about a raw value, which tells
 *     the value as surely as reading it. A raw table is read on its own (app_query_data { tableId }),
 *     where its person columns go as a profile and its text through the Privacy Shield.
 *   - the person columns of an app table reached by `expand` (its `subjectFields`) are left out of
 *     the expanded record, the way they are left out when that table is read itself.
 */

import { isLayerTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { personalFieldsOf, tableOf } from './personalKeys.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type RelationReads = { expand?: unknown; filter?: unknown; sort?: unknown; orderBy?: unknown };
type Refusal = { error: string; _fixHint: string };

/** The table a relation field of `table` points at, or null. */
function relatedTableOf(model: unknown, table: Obj, fieldKey: unknown): Obj | null {
    if (typeof fieldKey !== 'string') return null;
    const fields = Array.isArray(table.fields) ? table.fields.filter(isObject) : [];
    const f = fields.find((x) => x.key === fieldKey && x.type === 'relation');
    return f && isObject(f.relation) ? tableOf(model, f.relation.table) : null;
}

/** Every `field` of a filter clause, through any/all/not and lists. */
export function filterFields(entry: unknown, out: string[], depth = 0): string[] {
    if (!entry || typeof entry !== 'object' || depth > 8) return out;
    if (Array.isArray(entry)) {
        for (const e of entry) filterFields(e, out, depth + 1);
        return out;
    }
    const e = entry as Obj;
    if (typeof e.field === 'string') out.push(e.field);
    for (const k of ['any', 'all', 'not']) filterFields(e[k], out, depth + 1);
    return out;
}

/** The relation field keys a read reaches through: expand entries and dotted filter or sort fields. */
function relationRefs(reads: RelationReads): { via: string; field: string }[] {
    const out: { via: string; field: string }[] = [];
    for (const e of Array.isArray(reads.expand) ? reads.expand : []) {
        if (isObject(e) && typeof e.field === 'string') out.push({ via: 'expand', field: e.field });
    }
    const dotted = (via: string, f: string): void => { if (f.includes('.')) out.push({ via, field: f.split('.')[0] }); };
    for (const f of filterFields(reads.filter, [])) dotted('filter', f);
    const sorts = [reads.sort, ...(Array.isArray(reads.orderBy) ? reads.orderBy : [])];
    for (const s of sorts) if (isObject(s) && typeof s.field === 'string') dotted('sort', s.field);
    return out;
}

/** The refusal for a read that reaches a raw table through a relation, or null. */
export function relationReadRefusal(model: unknown, table: Obj, reads: RelationReads): Refusal | null {
    for (const ref of relationRefs(reads)) {
        const target = relatedTableOf(model, table, ref.field);
        if (!target || !isLayerTable(target)) continue;
        const name = String(target.name || target.key || target.id);
        return {
            error: `"${ref.field}" points at the raw table "${name}": its values are not read through a relation (${ref.via}).`,
            _fixHint: `Read "${name}" itself with app_query_data { tableId }: its personal columns come as a profile.`,
        };
    }
    return null;
}

/** The expanded keys of a record and the person columns of the table each comes from. */
function expandedPersonal(model: unknown, table: Obj, expand: unknown, aliasOf: (e: Obj) => string | null): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const e of Array.isArray(expand) ? expand : []) {
        if (!isObject(e)) continue;
        const alias = aliasOf(e);
        const target = relatedTableOf(model, table, e.field);
        if (!alias || !target) continue;
        const personal = Object.keys(personalFieldsOf(model, target));
        if (personal.length) out.set(alias, personal);
    }
    return out;
}

const withoutKeys = (v: unknown, keys: readonly string[], dropped: Set<string>): unknown => {
    if (Array.isArray(v)) return v.map((x) => withoutKeys(x, keys, dropped));
    if (!isObject(v)) return v;
    return Object.fromEntries(Object.entries(v).filter(([k]) => {
        if (!keys.includes(k)) return true;
        dropped.add(k);
        return false;
    }));
};

/**
 * The rows with the person columns of every expanded table left out of the expanded records, and
 * the `<alias>.<field>` names that were left out.
 */
export function maskExpanded(model: unknown, table: Obj, expand: unknown, rows: readonly Obj[], aliasOf: (e: Obj) => string | null): { rows: Obj[]; hidden: string[] } {
    const personal = expandedPersonal(model, table, expand, aliasOf);
    if (!personal.size) return { rows: [...rows], hidden: [] };
    const hidden = new Set<string>();
    const out = rows.map((r) => {
        const copy: Obj = { ...r };
        for (const [alias, keys] of personal) {
            if (!Object.hasOwn(copy, alias)) continue;
            const dropped = new Set<string>();
            copy[alias] = withoutKeys(copy[alias], keys, dropped);
            for (const k of dropped) hidden.add(`${alias}.${k}`);
        }
        return copy;
    });
    return { rows: out, hidden: [...hidden] };
}
