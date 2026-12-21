/**
 * The data model routes (appDataAdmin.js) for an app whose data is not on Postgres yet, on a
 * server that runs Postgres: its move at start failed.
 *
 *   GET  /:id/schema  also answers where the app's data is and, per field, why its move failed,
 *                     so the data model screen can say what to change.
 *   PUT  /:id/schema  saves by moving: the app moves to Postgres with the saved model, in one
 *                     transaction (core/dataEngine/studioPgSaveAndMove.mts), or nothing changes
 *                     and the answer names the fields Postgres still refuses.
 *
 * Owner only: both routes load the app through loadOwnedApp first.
 */

import { createRequire } from 'node:module';
import type { Response } from 'express';

import { readEngineState, realMigrationIo } from '../../core/dataEngine/studioPgMigrationIo.mts';
import type { EngineState } from '../../core/dataEngine/studioPgMigrationIo.mts';
import { saveAndMove } from '../../core/dataEngine/studioPgSaveAndMove.mts';
import type { SaveAndMoveIo, SaveAndMoveResult, UnmovableChange } from '../../core/dataEngine/studioPgSaveAndMove.mts';
import type { MigrationResult } from '../../core/dataEngine/studioPgMigration.mts';
import type { DataModel, Queryable } from '../../core/dataEngine/studioPgMigrationSchema.mts';
import { failureOf, problemLine, refusedMessage } from '../../core/dataEngine/studioPgMoveProblems.mts';
import type { MoveProblem } from '../../core/dataEngine/studioPgMoveProblems.mts';
import { isStudioEngineMigrating } from '../../utils/studioEngineMigrationState.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };
const log = nodeRequire('../../telemetry/log') as { warn(...args: unknown[]): void; info(...args: unknown[]): void };

type App = { id: string; userId: string };

export type MoveDeps = {
    /** The engine this server runs. */
    serverEngine(): string;
    migrating(): boolean;
    engineState(appId: string): Promise<EngineState | null>;
    saveAndMove(input: Parameters<typeof saveAndMove>[1]): Promise<SaveAndMoveResult>;
    /** The engine facade drops what it cached about the app once it moved. */
    invalidate(appId: string): Promise<void> | void;
};

/** A Solution stage manages this app's data model: then the ordinary save (and its lock) decides. */
async function managedByStage(client: Queryable, appId: string): Promise<boolean> {
    const res = await client.query('SELECT project_id FROM studio_apps WHERE id = $1', [appId]);
    const projectId = res.rows[0] ? res.rows[0].project_id ?? null : null;
    if (!projectId) return false;
    const parts = nodeRequire('../../stores/managedPartsDefault') as {
        assertManagedWrite(o: { kind: string; projectId: string | null; changedKeys: string[]; managedWrite: null; client: Queryable }): Promise<{ managed: boolean }>;
    };
    const lock = await parts.assertManagedWrite({ kind: 'app', projectId, changedKeys: ['dataModel'], managedWrite: null, client });
    return lock.managed === true;
}

function realDeps(): MoveDeps {
    const io: SaveAndMoveIo = { ...realMigrationIo(), managed: managedByStage };
    return {
        serverEngine: () => (nodeRequire('../../utils/engineFlag') as { getDialect(): string }).getDialect(),
        migrating: isStudioEngineMigrating,
        engineState: (appId) => readEngineState(appId),
        saveAndMove: (input) => saveAndMove(io, input),
        invalidate: (appId) => (nodeRequire('../../stores/studioAppDbStore') as { invalidate(id: string): Promise<void> }).invalidate(appId),
    };
}

let deps: MoveDeps | null = null;
const current = (): MoveDeps => (deps ||= realDeps());

/** A test's own seams (null: the real ones again). */
export function _setMoveDepsForTests(next: MoveDeps | null): void {
    deps = next;
}

/** What GET /:id/schema adds about where the app's data is (its owner reads it). */
export type EngineFields = {
    engine: string;
    /** On a Postgres server, the app is not there yet: saving the data model moves it. */
    engineMoveOnSave: boolean;
    engineMigrationError: string | null;
    engineMigrationProblems: MoveProblem[];
};

const NOT_MOVED_SENTENCE = 'The data of this app could not be moved to the new database. It is tried again at the next start, or when you save the data model.';

/** The engine fields of one app for its owner. */
export async function engineFieldsOf(app: App): Promise<EngineFields> {
    const d = current();
    const state = await d.engineState(app.id);
    const engine = state ? state.engine : 'sqlite';
    const notMoved = d.serverEngine() === 'pg' && engine !== 'pg';
    const problems = notMoved && state ? state.problems : [];
    // Never the stored message itself: a copy, storage or connection error can name a host, a
    // path or a row value. The log and the column keep it for operators; the owner gets the
    // fixed sentences the problems are built from.
    const failed = notMoved && !!state && state.error !== null;
    return {
        engine,
        engineMoveOnSave: notMoved,
        engineMigrationError: !failed ? null : (problems.length ? refusedMessage(problems) : NOT_MOVED_SENTENCE),
        engineMigrationProblems: problems,
    };
}

/** The sentence for a change the move cannot carry, with what to do instead. */
function unmovableSentence(c: UnmovableChange): string {
    if (c.kind === 'table_key') return `The table "${c.from}" cannot be renamed to "${c.to}" while its data moves to the new database. Save the other changes first, then rename it.`;
    if (c.kind === 'table_key_reused') return `The new table "${c.table}" takes the key of a table that is removed in this save; the move would give it that table's rows. Save the removal first, then add the new table.`;
    if (c.kind === 'field_key_reused') return `The new field "${c.table}.${c.field}" takes the key of a field that is removed in this save; the move would give it that field's values. Save the removal first, then add the new field.`;
    if (c.kind === 'field_key') return `The field "${c.table}.${c.from}" cannot be renamed to "${c.to}" while its data moves to the new database. Save the other changes first, then rename it.`;
    return `The field "${c.table}.${c.field}" cannot change from ${c.from} to ${c.to} while its data moves to the new database. Save the other changes first, then change its type.`;
}

/** How many values the move stored as empty: values that did not fit their field, relation values that named a missing row. */
type Emptied = { values: number; relations: number };

function emptiedBy(result: Partial<MigrationResult> | null | undefined): Emptied {
    const values = result && Number.isFinite(result.coercionCount) ? Number(result.coercionCount) : 0;
    const dangling = result && Array.isArray(result.danglingRelations) ? result.danglingRelations : [];
    return { values, relations: dangling.reduce((n, d) => n + (Number(d.rows) || 0), 0) };
}

/**
 * The migration report a moving save answers: the rows are copied, nothing is converted, and
 * `emptied` counts the values stored as empty (the editor says how many).
 */
function moveReport(emptied: Emptied) {
    return { statements: 0, summary: 'the data moved to the new database with this model', recomputed: [], converted: [], unsupported: [], indexed: [], emptied };
}

/** A refused move answered as a refused save, so the editor words it the same way and can show every field. */
function answerRefused(res: Response, problems: MoveProblem[]): void {
    res.status(422).json({
        error: problems.map(problemLine).join(' '),
        code: 'migration_failed',
        failure: failureOf(problems[0]),
        problems,
    });
}

/** The value of saveByMoving when it answered the request itself. */
export const ANSWERED = 'answered' as const;

type SaveBody = { dryRun?: unknown; expectedVersion?: unknown; activateBusinessRules?: unknown };
/** What saveDataModel answers that putSchema reads (ok, notFound, conflict), plus `moved`. */
/** What putSchema reads off a save-and-move; the save's own refusals were answered already, so they never appear here. */
export type MovedSave = {
    ok: boolean; version?: number; report?: unknown; moved?: boolean; notFound?: boolean;
    conflict?: boolean; currentVersion?: number; model?: DataModel;
    invalid?: false; errors?: string[]; migrationFailed?: false;
};

/** Map a finished save-and-move onto what putSchema answers; ANSWERED when it answered here. */
async function settle(res: Response, app: App, out: SaveAndMoveResult, dryRun: boolean): Promise<MovedSave | typeof ANSWERED | null> {
    if ('alreadyMoved' in out || 'managed' in out) return null;
    if ('notFound' in out) return { ok: false, notFound: true };
    if ('conflict' in out) return { ok: false, conflict: true, currentVersion: out.currentVersion, model: out.model };
    if ('unmovable' in out) {
        res.status(422).json({ error: 'Data model failed validation', code: 'move_unmovable', errors: out.unmovable.map(unmovableSentence), unmovable: out.unmovable });
        return ANSWERED;
    }
    if ('problems' in out) {
        answerRefused(res, out.problems);
        return ANSWERED;
    }
    const emptied = emptiedBy(out.result);
    if (dryRun) {
        res.json({ dryRun: true, currentVersion: out.version - 1, report: moveReport(emptied), moves: true });
        return ANSWERED;
    }
    await Promise.resolve(current().invalidate(app.id)).catch((err: unknown) => log.warn(`[StudioAppData] app ${app.id} moved, but its cached state could not be dropped:`, err));
    log.info(`[StudioAppData] app ${app.id}: its data moved to Postgres with the saved data model (version ${out.version})`);
    // The same line the start-up pass writes for an app it moved (counts only, never a value).
    if (emptied.values || emptied.relations) {
        log.warn(`[StudioAppData] app ${app.id}: ${emptied.values} values did not fit their field type and ${emptied.relations} relation values pointed at a missing row; they were stored as empty`);
    }
    return { ok: true, version: out.version, report: moveReport(emptied), moved: true };
}

/**
 * PUT /:id/schema for an app that is not on Postgres yet on a Postgres server: save by moving.
 * Null when this is not such an app (or a move pass is running: the ordinary save then answers
 * that the data is being moved), and the save goes its ordinary way. ANSWERED when the request
 * was answered here (a dry run, a refusal). Otherwise the saved result, which putSchema answers
 * as it answers any save. The model was validated by the caller.
 */
export async function saveByMoving(res: Response, app: App, model: DataModel, body: SaveBody): Promise<MovedSave | typeof ANSWERED | null> {
    const d = current();
    if (d.serverEngine() !== 'pg' || d.migrating()) return null;
    const state = await d.engineState(app.id);
    if (!state || state.engine === 'pg') return null;
    if (body.activateBusinessRules || (body.dryRun && model.businessRules)) {
        const error = 'Finish moving the app data to Postgres before reviewing or activating business rules.';
        res.status(422).json({ error, errors: [error], code: 'business_rule_invalid' });
        return ANSWERED;
    }
    const dryRun = body.dryRun === true;
    const expectedVersion = Number.isInteger(body.expectedVersion) ? body.expectedVersion as number : null;
    let out: SaveAndMoveResult;
    try {
        out = await d.saveAndMove({ appId: app.id, ownerId: app.userId, model, expectedVersion, dryRun });
    } catch (err) {
        // A refusal meant for the caller (a Solution stage's lock) is answered as the ordinary save answers it.
        const status = err && typeof err === 'object' ? (err as { status?: unknown }).status : undefined;
        if (typeof status === 'number' && status < 500) throw err;
        // Object storage, a file that is not the one the row names, a lock: not the owner's to fix.
        log.warn(`[StudioAppData] app ${app.id}: the save could not move its data:`, err instanceof Error ? err.message : err);
        throw new HttpError(503, 'engine_move_failed', 'The data of this app could not be moved to the new database right now. Try again in a few minutes.');
    }
    return settle(res, app, out, dryRun);
}
