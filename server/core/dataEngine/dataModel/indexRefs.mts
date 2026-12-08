/**
 * App Studio data model: the column references of a table's declared indexes
 * (`table.indexes[].fields`) in their stored form.
 *
 * An entry may name a column by field key or by field id; both plan the same
 * index, because its name is made from the ids (linkedFields.tableIndexName).
 * Stored, a reference is the field's ID: a key moves with a rename, and an entry
 * that still named the old key made every later save fail validation. A system
 * column (created_at, …) has no id and stays as it is.
 *
 * canonicalizeIndexRefs rewrites every reference to that form and drops the
 * ones that name no column of the table any more (the field was removed): an
 * index cannot outlive its column, and a stale entry would refuse every save
 * until someone edited the index list by hand. An entry left without a column,
 * and a second entry over the same columns, go too. An entry of another shape
 * is left for the validator to report, as is a reference to a field that exists
 * but has no stored column.
 *
 * Pure. Returns the same model object when nothing changes.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { SYSTEM_COLUMNS } = nodeRequire('./vocabulary.js') as { SYSTEM_COLUMNS: readonly string[] };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

interface FieldRef { id: string; key: string }

function fieldRefs(table: Obj): FieldRef[] {
    const fields = Array.isArray(table.fields) ? table.fields : [];
    return fields.filter((f): f is Obj => isObj(f) && typeof f.id === 'string' && typeof f.key === 'string')
        .map((f) => ({ id: f.id as string, key: f.key as string }));
}

/** The stored form of one reference, or null when it names no column of the table. */
function storedRef(ref: string, fields: FieldRef[]): string | null {
    if (SYSTEM_COLUMNS.includes(ref)) return ref;
    const field = fields.find((f) => f.id === ref) || fields.find((f) => f.key === ref);
    return field ? field.id : null;
}

/** The references of one entry when it has the shape of an index, or null (the validator reports it). */
function entryRefs(entry: unknown): string[] | null {
    const refs = isObj(entry) && Array.isArray(entry.fields) ? entry.fields : null;
    return refs && refs.length && refs.every((r) => typeof r === 'string') ? refs as string[] : null;
}

/**
 * The index list of one table in its stored form. `changed` is false when the
 * list already was; `dropped` names every reference that was removed.
 */
export function canonicalTableIndexes(table: Obj): { indexes: unknown[]; changed: boolean; dropped: string[] } {
    const fields = fieldRefs(table);
    const dropped: string[] = [];
    const seen = new Set<string>();
    const out: unknown[] = [];
    let changed = false;
    for (const entry of Array.isArray(table.indexes) ? table.indexes : []) {
        const refs = entryRefs(entry);
        if (!refs) {
            out.push(entry);
            continue;
        }
        const mapped = refs.map((ref) => storedRef(ref, fields));
        for (const [i, ref] of refs.entries()) if (mapped[i] === null && !dropped.includes(ref)) dropped.push(ref);
        const stored = mapped.filter((r): r is string => r !== null);
        const same = stored.length === refs.length && stored.every((r, i) => r === refs[i]);
        const sig = stored.join(',');
        const kept = stored.length > 0 && !seen.has(sig);
        if (!same || !kept) changed = true;
        if (!kept) continue;
        seen.add(sig);
        out.push(same ? entry : { ...(entry as Obj), fields: stored });
    }
    return { indexes: out, changed, dropped };
}

/**
 * `model` with every table's index references in their stored form (see the
 * header). `repairs` says, per table, which references were dropped.
 */
export function canonicalizeIndexRefs<M>(model: M): { model: M; repairs: string[] } {
    const repairs: string[] = [];
    if (!isObj(model) || !Array.isArray(model.tables)) return { model, repairs };
    let touched = false;
    const tables = model.tables.map((table: unknown) => {
        if (!isObj(table) || !Array.isArray(table.indexes)) return table;
        const { indexes, changed, dropped } = canonicalTableIndexes(table);
        if (!changed) return table;
        touched = true;
        const name = typeof table.key === 'string' ? table.key : String(table.id);
        if (dropped.length) repairs.push(`table "${name}": an index named ${dropped.map((r) => `"${r}"`).join(', ')}, no column of the table any more; taken out of the index`);
        const next: Obj = { ...table, indexes };
        if (!indexes.length) delete next.indexes;
        return next;
    });
    return touched ? { model: { ...model, tables } as M, repairs } : { model, repairs };
}

/**
 * The references of an index list that name no column of the table: what a
 * caller that takes an index list from a person or a model checks BEFORE the
 * list is stored, so a mistyped key is an error and not a silently shorter index.
 */
export function unknownIndexRefs(table: Obj, indexes: unknown): string[] {
    const fields = fieldRefs(table);
    const out: string[] = [];
    for (const entry of Array.isArray(indexes) ? indexes : []) {
        const refs = isObj(entry) && Array.isArray(entry.fields) ? entry.fields : [];
        for (const ref of refs) {
            if (typeof ref === 'string' && storedRef(ref, fields) === null && !out.includes(ref)) out.push(ref);
        }
    }
    return out;
}
