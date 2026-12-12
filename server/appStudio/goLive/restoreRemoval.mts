/**
 * "Restore removed field" (and a removed table): the open restore points of an app as the table
 * panel shows them, and the save that puts one removal back with its values (./restorePoints.mts
 * plans it, the migration guard fills the values in the save's own transaction). Used by
 * routes/studio/appDataRestore.mts.
 *
 * The list names fields, tables and counts only, never a value.
 */

import { createRequire } from 'node:module';
import { CLEARED_KEY, restoreFieldPlan, restoreTablePlan } from './restorePoints.mts';
import type { RestorePlan } from './restorePoints.mts';
import { say } from './say.mts';
import type { Queryable, RestorePoint } from '../../stores/studioAppData/restorePointStore.mts';
import type { NameReason } from './removedNames.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;
type App = { id: string; userId: string };

/** `clearedTo`: not a removed field but the values a change to that type cleared (the field is still there). */
export type RemovedField = { id: string; key: string; name: string; type: string; clearedTo?: string };
/**
 * How a person can be erased from what a removed table left (./restoreErase.mts): by a value of the
 * table's subject fields, by source key only (a raw table without subject fields), by a value of a
 * field the person picks (an app table: `personFields` are the kept table's fields), or not at all.
 */
export type PointErase = 'subject' | 'keys' | 'fields' | null;
export type OpenPoint = {
    id: string; tableId: string; table: string; tableName: string; kind: 'fields' | 'table'; fields: RemovedField[];
    rows: number; createdAt: string; expiresAt: string | null; erase: PointErase;
    personFields?: Array<{ key: string; name: string }>;
};

type SaveResult = Obj & { ok?: boolean; conflict?: boolean; invalid?: boolean; errors?: unknown; version?: number; restored?: number };

export type RestoreDeps = {
    db: () => Queryable;
    points: typeof import('../../stores/studioAppData/restorePointStore.mts');
    getModel: (app: App) => Promise<{ model: unknown; modelVersion: number } | null>;
    save: (app: App, model: Obj, opts: Obj) => Promise<SaveResult>;
};

function defaultDeps(): RestoreDeps {
    const data = () => nodeRequire('../../stores/studioAppDataStore') as {
        getDataModel: (a: string, o: string) => Promise<{ model: unknown; modelVersion: number } | null>;
        saveDataModel: (a: string, o: string, m: Obj, opts: Obj) => Promise<SaveResult>;
    };
    const points = nodeRequire('../../stores/studioAppData/restorePointStore.mts') as RestoreDeps['points'];
    return {
        db: () => points.coreDb(),
        points,
        getModel: (app) => data().getDataModel(app.id, app.userId),
        save: (app, model, opts) => data().saveDataModel(app.id, app.userId, model, opts),
    };
}

/** The type as the person picked it: a whole number is its own kind (the panel names it so). */
const logicalType = (f: Obj): string => (f.type === 'number' && f.subtype === 'integer' ? 'integer' : String(f.type ?? 'text'));

const fieldView = (f: Obj): RemovedField => ({
    id: String(f.id), key: String(f.key), name: String(f.name ?? f.key), type: logicalType(f),
    ...(typeof f[CLEARED_KEY] === 'string' ? { clearedTo: String(f[CLEARED_KEY]) } : {}),
});

function eraseOf(p: RestorePoint): PointErase {
    if (p.kind !== 'table') return null;
    if (p.tableDef?.layer !== 'raw') return 'fields';
    const subject = p.tableDef.subjectFields;
    return Array.isArray(subject) && subject.length ? 'subject' : 'keys';
}

/** The fields of a removed app table a person can be found by: those that hold text a person types. */
const PERSON_TYPES = new Set(['text', 'richtext', 'number', 'select']);
function personFieldsOf(p: RestorePoint): Array<{ key: string; name: string }> {
    const fields = Array.isArray(p.tableDef?.fields) ? p.tableDef.fields as Obj[] : [];
    return fields.filter((f) => typeof f.key === 'string' && PERSON_TYPES.has(String(f.type ?? 'text')))
        .map((f) => ({ key: String(f.key), name: String(f.name ?? f.key) }));
}

const pointView = (p: RestorePoint): OpenPoint => {
    const erase = eraseOf(p);
    return {
        id: p.id, tableId: p.tableId, table: p.tableKey, tableName: String(p.tableDef?.name || p.tableKey), kind: p.kind,
        fields: p.fields.map(fieldView), rows: p.rows, createdAt: p.createdAt, expiresAt: p.expiresAt, erase,
        ...(erase === 'fields' ? { personFields: personFieldsOf(p) } : {}),
    };
};

/** The open restore points of the app (of one table when given), newest first. */
export async function openRestorePoints(app: App, tableId: string | null, deps: RestoreDeps = defaultDeps()): Promise<OpenPoint[]> {
    return (await deps.points.listOpenPoints(deps.db(), app.id, tableId)).map(pointView);
}

/** A refusal in English with the key the table panel shows in the person's language. */
function refusal(status: number, code: string, key: string, extra: Obj = {}): Error {
    const said = say(key);
    return new HttpError(status, code, said.text, { msg: said.msg, ...extra });
}

/**
 * The check before publication refused the save: its sentence, in the person's language too, and
 * the model the restore would save. A request for a second person names the save by that model
 * (modelGate.mts modelSubject), as the table panel's own save sends the model it saved.
 */
function withSentence(err: unknown, model: unknown): unknown {
    const e = err as { status?: number; code?: string; message?: string; details?: Obj };
    const code = String(e?.code ?? '');
    if (typeof e?.status !== 'number' || !code.startsWith('golive.')) return err;
    const msg = e.details?.msg ?? e.details?.sentenceMsg;
    return new HttpError(e.status, code, String(e.message ?? ''), { ...e.details, ...(msg ? { msg } : {}), model });
}

async function saveRestore(app: App, plan: RestorePlan, input: RestoreInput, expectedVersion: number | null, deps: RestoreDeps): Promise<{ version: number; restored: number }> {
    if ('refused' in plan) throw new HttpError(plan.refused.status, plan.refused.code, plan.refused.message, { msg: plan.refused.msg });
    let saved: SaveResult;
    // A restore of a live app is a save the check before publication judges like any other (a table
    // back gives its roles their rights again): the person answers it as they answer a save.
    const goLive = { acks: input.acks ?? [], reasons: input.reasons ?? [], actorId: input.actorId };
    try {
        saved = await deps.save(app, plan.model, { expectedVersion, convertTypes: true, restore: plan.restore, goLive });
    } catch (err) {
        throw withSentence(err, plan.model);
    }
    if (saved.conflict) throw refusal(409, 'conflict', 'studio_tests.restore_err_conflict');
    if (saved.invalid) throw refusal(422, 'invalid', 'studio_tests.restore_err_invalid', { errors: saved.errors });
    if (!saved.ok) throw refusal(422, 'restore_refused', 'studio_tests.restore_err_refused');
    return { version: Number(saved.version), restored: Number(saved.restored ?? 0) };
}

/**
 * `pointId`: the point the panel listed (a field can be in more than one); without it, the newest that holds the field.
 * `acks` and `reasons`: the person's answers to the check before publication, as a save sends them.
 */
export type RestoreInput = {
    tableId: string; fieldId?: string | null; pointId?: string | null; expectedVersion?: number | null; actorId: string;
    acks?: string[]; reasons?: NameReason[];
};

async function fieldPoint(app: App, input: RestoreInput & { fieldId: string }, deps: RestoreDeps): Promise<RestorePoint | null> {
    if (input.pointId) return deps.points.fieldPointById(deps.db(), app.id, input.pointId, input.tableId, input.fieldId);
    return deps.points.pointOfField(deps.db(), app.id, input.tableId, input.fieldId);
}

/** Puts a removed field (or, without `fieldId`, a removed table) back with its values. */
export async function restoreRemoval(app: App, input: RestoreInput, deps: RestoreDeps = defaultDeps()): Promise<{ version: number; restored: number }> {
    const meta = await deps.getModel(app);
    const model = meta?.model ?? { tables: [] };
    const expected = Number.isInteger(input.expectedVersion) ? Number(input.expectedVersion) : (meta?.modelVersion ?? null);
    const plan = input.fieldId
        ? restoreFieldPlan(model, await fieldPoint(app, { ...input, fieldId: input.fieldId }, deps), input.tableId, input.fieldId)
        : restoreTablePlan(model, await deps.points.pointOfTable(deps.db(), app.id, input.tableId));
    return saveRestore(app, plan, input, expected, deps);
}

/**
 * The restore point that holds a field an old version still reads, if one is open: the field's own,
 * else the one of its whole removed table (the rollback refusal names it).
 */
export async function pointHolding(appId: string, tableId: string, fieldId: string, deps: Pick<RestoreDeps, 'db' | 'points'> = defaultDeps()): Promise<OpenPoint | null> {
    const p = await deps.points.pointOfField(deps.db(), appId, tableId, fieldId) ?? await deps.points.pointOfTable(deps.db(), appId, tableId);
    return p ? pointView(p) : null;
}
