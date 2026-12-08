/**
 * App Studio data model: an app whose data is not on the new database (Postgres) yet.
 *
 * The server moves every app at start. A move that fails leaves the app where it was and
 * records why, per field (server/core/dataEngine/studioPgMoveProblems.mts). GET /:id/schema
 * carries that state, and saving the data model moves the data (save and move,
 * server/core/dataEngine/studioPgSaveAndMove.mts). This module reads the state, words each
 * problem for the owner, and makes the two fixes the notice offers.
 */

import type { TranslateFn } from '@/hooks/useTranslation';
import type { DataModel, ModelField, ModelTable } from './tablesManagerModel';

/** One field the move could not carry, as the server records it. */
export interface MoveProblem {
    table: string;
    tableId: string;
    field: string | null;
    fieldId: string | null;
    /** A FAILURE_REASONS id (server/stores/studioAppData/migrationFailure.mts) or a planner error code. */
    reasonId: string;
    /** The server's sentence for the reason, used when this module has no words of its own for it. */
    reason: string;
    /** The database's own wording of an expression error, when it has one. */
    detail?: string;
}

/** The engine fields GET /:id/schema answers for the owner. */
export interface EngineState {
    engine: string;
    /** True when the server runs Postgres and this app's data is not on it: saving the data model moves it. */
    moveOnSave: boolean;
    error: string | null;
    problems: MoveProblem[];
}

export const MOVED_STATE: EngineState = Object.freeze({ engine: 'pg', moveOnSave: false, error: null, problems: [] }) as EngineState;

const isText = (v: unknown): v is string => typeof v === 'string';

function problemOf(raw: unknown): MoveProblem | null {
    if (!raw || typeof raw !== 'object') return null;
    const p = raw as Record<string, unknown>;
    if (!isText(p.table) || !isText(p.reasonId)) return null;
    return {
        table: p.table,
        tableId: isText(p.tableId) ? p.tableId : '',
        field: isText(p.field) ? p.field : null,
        fieldId: isText(p.fieldId) ? p.fieldId : null,
        reasonId: p.reasonId,
        reason: isText(p.reason) ? p.reason : '',
        ...(isText(p.detail) && p.detail ? { detail: p.detail } : {}),
    };
}

/** The problems of a response (GET /:id/schema, a refused save), dropping anything without the shape. */
export function problemsOf(raw: unknown): MoveProblem[] {
    return Array.isArray(raw) ? raw.map(problemOf).filter((p): p is MoveProblem => p !== null) : [];
}

/** The engine state of a GET /:id/schema response; an answer without it is an app that needs no move. */
export function engineStateOf(res: unknown): EngineState {
    const r = (res && typeof res === 'object' ? res : {}) as Record<string, unknown>;
    if (r.engineMoveOnSave !== true) return MOVED_STATE;
    return {
        engine: isText(r.engine) ? r.engine : 'sqlite',
        moveOnSave: true,
        error: isText(r.engineMigrationError) ? r.engineMigrationError : null,
        problems: problemsOf(r.engineMigrationProblems),
    };
}

/** "table.field", or the table alone for a problem about the whole table. */
export function problemPlace(p: MoveProblem): string {
    return p.field ? `${p.table}.${p.field}` : p.table;
}

/** The reason of one problem in the owner's words. */
export function moveProblemReason(p: MoveProblem, t: TranslateFn): string {
    switch (p.reasonId) {
        case 'unknown_function': return t('studio_app_move.reason.unknown_function', 'The expression calls a function the new database does not have.');
        case 'unknown_column': return t('studio_app_move.reason.unknown_column', 'The expression names a column the table does not have.');
        case 'type_mismatch': return t('studio_app_move.reason.type_mismatch', 'The expression mixes types the new database cannot combine.');
        case 'not_deterministic': return t('studio_app_move.reason.not_deterministic', 'A stored computed field may only use functions that always give the same answer for the same row.');
        case 'generated_chain': return t('studio_app_move.reason.generated_chain', 'The new database does not let a stored computed field read another stored computed field.');
        case 'division_by_zero': return t('studio_app_move.reason.division_by_zero', 'The expression divides by zero for at least one row.');
        case 'invalid_value': return t('studio_app_move.reason.invalid_value', 'At least one row holds a value this field cannot store on the new database.');
        case 'duplicate_values': return t('studio_app_move.reason.duplicate_values', 'The field must be unique, but at least two rows hold the same value.');
        case 'timeout': return t('studio_app_move.reason.timeout', 'Moving this table took longer than the database allows.');
        default: return p.reason || t('studio_app_move.reason.other', 'The new database refused this field.');
    }
}

/** Whether a field is a stored computed field: the only kind "keep its current values" applies to. */
export function isStoredComputed(field: ModelField | null | undefined): boolean {
    return !!field && field.type === 'computed' && !!field.computed && field.computed.stored !== false;
}

/**
 * A stored computed field as the plain field of its result type: the values it holds stay, and new
 * rows get a value typed in. The same mapping as the server's plainFieldOf
 * (server/core/dataEngine/studioPgMigrationSchema.mts).
 */
export function asPlainField(field: ModelField): ModelField {
    const { computed, ...rest } = field;
    const resultType = computed?.type;
    if (resultType === 'integer') return { ...rest, type: 'number', subtype: 'integer' };
    if (resultType === 'number') return { ...rest, type: 'number' };
    return { ...rest, type: 'text' };
}

/** The table and field a problem points at in the draft: by id, else by key (null when it is gone). */
export function problemTarget(tables: ModelTable[], p: MoveProblem): { table: ModelTable; field: ModelField | null } | null {
    const table = tables.find((tbl) => tbl.id === p.tableId) || tables.find((tbl) => tbl.key === p.table);
    if (!table) return null;
    if (!p.field && !p.fieldId) return { table, field: null };
    const fields = Array.isArray(table.fields) ? table.fields : [];
    const field = fields.find((f) => !!p.fieldId && f.id === p.fieldId) || fields.find((f) => f.key === p.field) || null;
    return { table, field };
}

/** The draft with the problem's field as a plain field of its result type; the same model when there is nothing to change. */
export function withPlainField(model: DataModel, p: MoveProblem): DataModel {
    const target = problemTarget(model.tables, p);
    const field = target?.field;
    if (!target || !field || !isStoredComputed(field)) return model;
    const tables = model.tables.map((tbl) => (tbl !== target.table ? tbl : {
        ...tbl,
        fields: (tbl.fields || []).map((f) => (f === field ? asPlainField(f) : f)),
    }));
    return { ...model, tables };
}
