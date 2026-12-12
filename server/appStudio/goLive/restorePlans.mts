/**
 * What "Restore" asks of a save: the data model with a removed field or table back (a field at the
 * place it had), or with cleared values back under the type they had; or why it cannot. The save
 * itself fills the values (./restorePoints.mts fillRestored).
 */

import type { RestorePoint } from '../../stores/studioAppData/restorePointStore.mts';
import type { RestoreRequest } from './restorePoints.mts';
import { say } from './say.mts';
import type { Msg } from './say.mts';

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The descriptor a point of cleared values keeps: the field as it was, and the type its values did not fit. */
export const CLEARED_KEY = 'clearedTo';

/** Where a field stood among the fields of its table: "Restore" puts it back there. */
export const POSITION_KEY = 'position';

/** A field that named a person in its raw table (`subjectFields`): erasing a person reaches its kept values. */
export const SUBJECT_KEY = 'subjectField';

export type RestorePlan = { model: Obj; restore: RestoreRequest[] } | { refused: { status: number; code: string; message: string; msg: Msg } };

/** A refusal in English, with the key the table panel shows in the person's language. */
function refused(status: number, code: string, key: string, values?: Record<string, string>): RestorePlan {
    const said = say(key, values);
    return { refused: { status, code, message: said.text, msg: said.msg } };
}

/** A field as the model holds it: without what its restore point adds (its place, the type its values did not fit). */
export function fieldOfPoint(f: Obj): Obj {
    const { [POSITION_KEY]: _at, [CLEARED_KEY]: _to, [SUBJECT_KEY]: _subject, ...field } = f;
    return field;
}

/** The fields with `field` back at the place it had, or at the end when that place is gone. */
function atPosition(fields: Obj[], field: Obj, position: unknown): Obj[] {
    const at = Number.isInteger(position) && Number(position) >= 0 && Number(position) <= fields.length ? Number(position) : fields.length;
    return [...fields.slice(0, at), field, ...fields.slice(at)];
}

/** Cleared values back: the field goes back to the type its values had, and they fill the cells still empty. */
function restoreClearedPlan(base: Obj, tables: Obj[], table: Obj, point: RestorePoint, kept: Obj): RestorePlan {
    const fields = Array.isArray(table.fields) ? table.fields as Obj[] : [];
    const was = fieldOfPoint(kept);
    const nextFields = fields.map((f) => (f.id === kept.id ? { ...was, name: f.name ?? was.name } : f));
    const nextTables = tables.map((t) => (t === table ? { ...t, fields: nextFields } : t));
    return { model: { ...base, tables: nextTables }, restore: [{ pointId: point.id, tableId: String(table.id), fieldId: String(kept.id), onlyEmpty: true }] };
}

/** The model with a removed field back on its table (at its old place), or cleared values back; what the save fills; or why it cannot. */
export function restoreFieldPlan(model: unknown, point: RestorePoint | null, tableId: string, fieldId: string): RestorePlan {
    if (!point) return refused(404, 'restore_point_not_found', 'studio_tests.restore_err_field_gone');
    const kept = point.fields.find((f) => f.id === fieldId);
    const base: Obj = isObj(model) ? model : {};
    const tables = Array.isArray(base.tables) ? base.tables as Obj[] : [];
    const table = tables.find((t) => isObj(t) && t.id === tableId);
    if (!kept || !table) return refused(409, 'restore_table_missing', 'studio_tests.restore_err_table_missing');
    const fields = Array.isArray(table.fields) ? table.fields as Obj[] : [];
    const present = fields.some((f) => f.id === fieldId);
    if (present && typeof kept[CLEARED_KEY] === 'string') return restoreClearedPlan(base, tables, table, point, kept);
    if (present) return refused(409, 'restore_field_present', 'studio_tests.restore_err_field_present');
    const field = fieldOfPoint(kept);
    if (fields.some((f) => f.key === field.key)) {
        return refused(409, 'restore_key_taken', 'studio_tests.restore_err_field_name_taken', { name: String(field.key) });
    }
    const nextTables = tables.map((t) => (t === table ? { ...t, fields: atPosition(fields, field, kept[POSITION_KEY]) } : t));
    return { model: { ...base, tables: nextTables }, restore: [{ pointId: point.id, tableId, fieldId }] };
}

/** The model with a removed table back, and what the save fills; or why it cannot. */
export function restoreTablePlan(model: unknown, point: RestorePoint | null): RestorePlan {
    if (!point || !point.tableDef) return refused(404, 'restore_point_not_found', 'studio_tests.restore_err_table_gone');
    const base: Obj = isObj(model) ? model : {};
    const tables = Array.isArray(base.tables) ? base.tables as Obj[] : [];
    if (tables.some((t) => isObj(t) && t.id === point.tableId)) return refused(409, 'restore_table_present', 'studio_tests.restore_err_table_present');
    if (tables.some((t) => isObj(t) && t.key === point.tableKey)) {
        return refused(409, 'restore_key_taken', 'studio_tests.restore_err_table_name_taken', { name: point.tableKey });
    }
    return { model: { ...base, tables: [...tables, point.tableDef] }, restore: [{ pointId: point.id, tableId: point.tableId }] };
}
