// The change route of a field the live version reads, and the restore points of removed fields
// and tables (server: appStudio/goLive/fieldChangeRoute.mts, routes/studio/appDataRestore.mts).
// Every answer counts rows and names fields; no row value is in it.

import { apiJson } from '@/api/typedRequest';

import type { GoLiveAnswers } from '../tests/goLiveApi';
import type { Msg, MsgValue } from '../tests/sayMsg';

/** What changes: a type, the rules the new field gets at the finish, or a new stored rule. */
export type FieldChange = {
    type?: string;
    required?: boolean;
    unique?: boolean;
    computed?: { expr: string; stored?: boolean };
    key?: string;
    name?: string;
};

type FieldChangeStepKey = 'add' | 'fill' | 'switch' | 'publish' | 'finish';
type FieldChangeStep = 'filling' | 'switched' | 'done' | 'cancelled';

/** A place of the app that reads a field, by name; `moves: false` with `why`: the switch cannot move it. */
export interface FieldChangePlace {
    kind: 'component' | 'action' | 'measure' | 'code' | 'test';
    id: string;
    name: MsgValue;
    moves: boolean;
    why?: Msg;
}

/** What the finish of a switched change waits for (server: fieldChangeWords.mts FinishWait). */
export interface FieldChangeWait {
    kind: 'publish' | 'places' | 'watch' | 'alerted';
    msg: Msg;
    text: string;
    /** The watch: about when it turns green (its end plus one pass of its job). */
    until?: string | null;
    places?: FieldChangePlace[];
}

/** Where an open change stands: the job that fills the new field, or what the finish waits for and what the switch moved. */
interface FieldChangeStatus {
    fill?: 'running' | 'filled' | 'again' | 'failed';
    waits?: FieldChangeWait | null;
    moved?: FieldChangePlace[];
}

export interface FieldChangeRow {
    id: string;
    tableId: string;
    fromFieldId: string;
    toFieldId: string;
    change: FieldChange;
    step: FieldChangeStep;
    jobId: string | null;
    createdAt: string;
    switchedAt: string | null;
    status?: FieldChangeStatus;
}

export interface FieldChangeProposal {
    tableId: string;
    table: string;
    field: string;
    fieldName?: string;
    newField: { key: string; type: string; name?: string };
    /** Rows; with a value; of those, how many fit the new type and how many do not; places that read the field. */
    counts: { rows: number; values: number; fit?: number; wontFit: number; places: number };
    places?: FieldChangePlace[];
    summary?: Msg;
    liveReads: boolean;
    busy: boolean;
    open: FieldChangeRow | null;
    steps: Array<{ key: FieldChangeStepKey; text: string; msg?: Msg }>;
}

/** The switch: how many places changed, which places moved, and which it could not move (with why). */
export interface FieldChangeSwitched { change: FieldChangeRow; places: number; moved?: FieldChangePlace[]; unmoved?: FieldChangePlace[] }

export interface RestorePoint {
    id: string;
    kind: 'fields' | 'table';
    tableId: string;
    table: string;
    /** The table's human name (its key when it had none). */
    tableName: string;
    /** `clearedTo`: the values a type change cleared, kept; putting them back turns the field back into `type`. */
    fields: Array<{ id: string; key: string; name?: string; type?: string; clearedTo?: string }>;
    rows: number;
    expiresAt: string | null;
    createdAt: string;
    /** How a person is erased from a removed table's point: by a value of its subject fields, by source key, or not. */
    erase: 'subject' | 'keys' | 'fields' | null;
    /** A removed app table: the fields a person can be found by (erase `fields`). */
    personFields?: Array<{ key: string; name: string }>;
}

/** What the erase from a removed table took out: the source keys, the kept rows, the refused rows. */
export interface RemovedEraseResult { keys: number; rows: number; rejects: number }

/** The query of an app's field changes, shared by the table panel and the designer. */
export const fieldChangesKey = (appId: string) => ['studioFieldChanges', appId] as const;

/** An open change: the job fills the new field, or the draft reads it and the finish waits. */
export const isOpenChange = (c: FieldChangeRow): boolean => c.step === 'filling' || c.step === 'switched';

const at = (appId: string, tableId: string, fieldId: string) => ({ id: appId, tableId, fieldId });
const step = (appId: string, changeId: string) => ({ id: appId, changeId });

export const fieldChangeApi = {
    preview: (appId: string, tableId: string, fieldId: string, change: FieldChange) =>
        apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/fields/{fieldId}/change/preview', { proposal: FieldChangeProposal }>(
            'POST /api/studio-apps/{id}/data/tables/{tableId}/fields/{fieldId}/change/preview', { params: at(appId, tableId, fieldId), body: { change } }),
    start: (appId: string, tableId: string, fieldId: string, change: FieldChange) =>
        apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/fields/{fieldId}/change', { change: FieldChangeRow; jobId: string | null }>(
            'POST /api/studio-apps/{id}/data/tables/{tableId}/fields/{fieldId}/change', { params: at(appId, tableId, fieldId), body: { change } }),
    list: (appId: string) =>
        apiJson<'GET /api/studio-apps/{id}/data/field-changes', { changes: FieldChangeRow[] }>('GET /api/studio-apps/{id}/data/field-changes', { params: { id: appId } }),
    switchTo: (appId: string, changeId: string) =>
        apiJson<'POST /api/studio-apps/{id}/data/field-changes/{changeId}/switch', FieldChangeSwitched>(
            'POST /api/studio-apps/{id}/data/field-changes/{changeId}/switch', { params: step(appId, changeId) }),
    /** `handled`: the code components and tests (`code:<name>`, `test:<id>`) the owner says they changed. */
    finish: (appId: string, changeId: string, handled: string[] = []) =>
        apiJson<'POST /api/studio-apps/{id}/data/field-changes/{changeId}/finish', { change: FieldChangeRow }>(
            'POST /api/studio-apps/{id}/data/field-changes/{changeId}/finish', { params: step(appId, changeId), body: handled.length ? { handled } : {} }),
    cancel: (appId: string, changeId: string) =>
        apiJson<'POST /api/studio-apps/{id}/data/field-changes/{changeId}/cancel', { change: FieldChangeRow }>(
            'POST /api/studio-apps/{id}/data/field-changes/{changeId}/cancel', { params: step(appId, changeId) }),
    /** `keeps: false`: this server keeps no restore point (its app data is not on Postgres). */
    restorePoints: (appId: string, tableId?: string) =>
        apiJson<'GET /api/studio-apps/{id}/data/restore-points', { restorePoints: RestorePoint[]; keepDays?: number; keeps?: boolean }>(
            'GET /api/studio-apps/{id}/data/restore-points', { params: { id: appId }, ...(tableId ? { query: { tableId } } : {}) }),
    /** `pointId`: the restore point the panel listed (a field can be in more than one); `answers` as restoreTable. */
    restoreField: (appId: string, tableId: string, fieldId: string, pointId?: string, answers?: GoLiveAnswers) =>
        apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/removed-fields/{fieldId}/restore', { success: boolean; version: number; restored: number }>(
            'POST /api/studio-apps/{id}/data/tables/{tableId}/removed-fields/{fieldId}/restore', {
                params: at(appId, tableId, fieldId),
                body: { ...(pointId ? { pointId } : {}), ...(answers ? { expectedVersion: null, ...answers } : {}) },
            }),
    /**
     * `answers`: what the person answered the check of a live app (acknowledgements, reasons), as a
     * data model save sends them; without them a restore that needs them is refused with `goLive`.
     */
    restoreTable: (appId: string, tableId: string, answers?: GoLiveAnswers) =>
        apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/restore', { success: boolean; version: number; restored: number }>(
            // expectedVersion null: the version the server holds, as without a body.
            'POST /api/studio-apps/{id}/data/tables/{tableId}/restore', { params: { id: appId, tableId }, body: answers ? { expectedVersion: null, ...answers } : {} }),
    eraseFromRemoved: (appId: string, tableId: string, body: { subject: string; fields?: string[] } | { keys: string[] }) =>
        apiJson<'POST /api/studio-apps/{id}/data/tables/{tableId}/removed/erase', RemovedEraseResult>(
            'POST /api/studio-apps/{id}/data/tables/{tableId}/removed/erase', { params: { id: appId, tableId }, body }),
};

/** The types a rule can fill from another field (server: FILLABLE in fieldChangeRoute.mts). */
export const FILLABLE_TYPES = ['text', 'richtext', 'number', 'date', 'datetime', 'bool', 'select', 'multiselect'] as const;
