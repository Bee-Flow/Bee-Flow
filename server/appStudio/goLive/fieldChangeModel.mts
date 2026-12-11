/**
 * The data model edits of a safe field change (./fieldChangeRoute.mts): the new field next to the
 * old one under a key of its own, the derive rule that keeps it current, and a table changed in a
 * model. Pure, but for the random ids.
 */

import { randomBytes } from 'node:crypto';
import type { Field, FieldChange, Model, Obj, Table } from './fieldChangeDeps.mts';

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

function freeKey(table: Table, wanted: string): string {
    const taken = new Set(table.fields.map((f) => f.key));
    if (!taken.has(wanted)) return wanted;
    for (let i = 2; ; i += 1) if (!taken.has(`${wanted}_${i}`)) return `${wanted}_${i}`;
}

const newId = (prefix: string): string => `${prefix}${randomBytes(5).toString('hex')}`;

/** The new field: the old one with the new type (and computed rule), under a key of its own; its rules come at the finish. */
export function newFieldOf(table: Table, field: Field, change: FieldChange, id = newId('fld_')): Field {
    const { required: _r, unique: _u, ...base } = field;
    const out: Field = { ...base, id, key: freeKey(table, change.key || `${field.key}_new`), name: change.name || `${field.name || field.key} (new)` };
    if (change.type) out.type = change.type;
    if (change.computed) { out.type = 'computed'; out.computed = { ...(isObj(field.computed) ? field.computed : {}), ...change.computed, stored: change.computed.stored !== false }; }
    return out;
}

/** The derive rule that keeps the new field current from the old one (none for a stored rule). */
export function ruleOf(field: Field, target: Field, id = newId('dr_')): Obj | null {
    return target.type === 'computed' ? null : { id, kind: 'expr', target: target.key, expr: field.key };
}

export function withTable(model: Model, tableId: string, edit: (t: Table) => Table): Model {
    return { ...model, tables: (Array.isArray(model.tables) ? model.tables : []).map((t) => (isObj(t) && t.id === tableId ? edit(t as Table) : t)) };
}
