/**
 * The indexes of a model table, each with the reason it exists. One list for the refresh, which
 * builds them on the next table before the swap (shadowSwap.mts), and for the Speed panel, which
 * shows them (modelSpeed.mts).
 *
 *   row_id        the primary key on `id`
 *   list          (created_at, id), newest first: what a list of its rows reads
 *   key           a unique index per declared key (`table.keys`)
 *   measure_date  the date field of a measure (measureCanonical.mts marks it, `indexReason`)
 *   link          a link column a measure follows (the same, `indexReason: "link"`)
 *   person        an index a person declared: `indexed: true` without a reason, or an entry of
 *                 `table.indexes`
 *
 * The declared ones carry the names the data model's migration gives them (migrationLinked.js
 * declaredIndexList), so the migration of a later save finds them on the live table to drop.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const linked = nodeRequire('../../core/dataEngine/dataModel/migrationLinked.js') as {
    declaredIndexList: (table: unknown) => Array<{ name: string; fieldIds: string[]; keys: string[] }>;
};

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type IndexReason = 'row_id' | 'list' | 'key' | 'measure_date' | 'link' | 'person';
export type ModelIndex = { name: string; columns: string[]; unique: boolean; reason: IndexReason };

/** The names of the indexes every model table has (shadowSwap.mts renames them at the swap). */
export const pkName = (id: string): string => `pk_${id}`;
/** The name of the row id's key on the next table of a refresh, until the swap gives it `pkName`. */
export const pkNextName = (id: string): string => `pk_next_${id}`;
export const recentName = (id: string): string => `ix_${id}_recent`;
export const keyName = (id: string, i: number): string => `uq_${id}_k${i}`;

const fieldsOf = (t: Obj): Obj[] => (Array.isArray(t.fields) ? t.fields.filter(isObject) : []);

/** The reason of a declared index: the one a save recorded on its single field, else a person's. */
function declaredReason(t: Obj, fieldIds: string[]): IndexReason {
    if (fieldIds.length !== 1) return 'person';
    const field = fieldsOf(t).find((f) => f.id === fieldIds[0]);
    const why = field && field.indexed === true ? field.indexReason : null;
    return why === 'measure_date' || why === 'link' ? why : 'person';
}

/** The declared indexes of a model table (`indexed` fields and `table.indexes`), as name and columns. */
export function declaredModelIndexes(t: Obj): Array<{ name: string; columns: string[]; reason: IndexReason }> {
    if (!Array.isArray(t.fields) || typeof t.id !== 'string') return [];
    return linked.declaredIndexList(t).map((ix) => ({ name: ix.name, columns: ix.keys, reason: declaredReason(t, ix.fieldIds) }));
}

/** Every index of a model table with its reason (the header), in the order a person reads them. */
export function modelIndexes(t: Obj): ModelIndex[] {
    const id = String(t.id);
    const keys = Array.isArray(t.keys) ? t.keys.filter(Array.isArray).map((k) => k.map(String)) : [];
    return [
        { name: pkName(id), columns: ['id'], unique: true, reason: 'row_id' },
        ...keys.map((k, i): ModelIndex => ({ name: keyName(id, i), columns: k, unique: true, reason: 'key' })),
        ...declaredModelIndexes(t).map((ix): ModelIndex => ({ ...ix, unique: false })),
        { name: recentName(id), columns: ['created_at', 'id'], unique: false, reason: 'list' },
    ];
}
