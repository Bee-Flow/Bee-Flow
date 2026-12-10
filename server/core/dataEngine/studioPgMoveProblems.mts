/**
 * Why an App Studio app could not be moved from SQLite to Postgres, field by field.
 *
 * A move either carries every field as the model says or does not happen: a stored computed
 * field Postgres refuses fails the app's move (studioPgMigrationSchema.mts finds which fields),
 * and the app stays on SQLite with these problems on its row (studio_apps.engine_migration_problems)
 * until its owner changes the fields and saves (the save moves the app, studioPgSaveAndMove.mts).
 *
 * A problem carries a fixed reason id and sentence (stores/studioAppData/migrationFailure.mts
 * FAILURE_REASONS), or the planner's own refusal (its code and its own sentence). The database's
 * wording is kept only for an error about the expression itself (SQLSTATE class 42: an unknown
 * function, a type that does not fit): that text quotes the expression, never a row value.
 */

import { FAILURE_REASONS, migrationFailureReason } from '../../stores/studioAppData/migrationFailure.mts';

export type MoveProblem = {
    table: string;
    tableId: string;
    /** Null when the problem is the table's (a row the table refused), not one field's. */
    field: string | null;
    fieldId: string | null;
    /** A FAILURE_REASONS id, or the code of the planner's own refusal (e.g. computed_expr_too_long). */
    reasonId: string;
    /** The sentence for the owner and the log. */
    reason: string;
    /** The database's wording of a refused expression; only for SQLSTATE class 42. */
    detail?: string;
};

/** Where a problem is: the table, and the field when one is to blame. */
export type ProblemAt = { table: string; tableId: string; field?: string | null; fieldId?: string | null };

/** The longest database wording kept on a problem. */
const MAX_DETAIL = 300;
/** The most problems kept on one app (the rest are counted in the message). */
export const MAX_PROBLEMS = 50;

type ErrorLike = { status?: unknown; code?: unknown; sqlState?: unknown; message?: unknown; expose?: unknown };

/** The planner's own refusal: an HttpError (4xx, exposed) whose sentence was written for the owner. */
function plannerRefusal(e: ErrorLike): boolean {
    return typeof e.status === 'number' && e.status >= 400 && e.status < 500 && e.expose === true && typeof e.code === 'string';
}

/** One problem from the error a statement, the planner or the copy threw. */
export function problemOf(err: unknown, at: ProblemAt): MoveProblem {
    const e = (err && typeof err === 'object' ? err : {}) as ErrorLike;
    const where = { table: at.table, tableId: at.tableId, field: at.field ?? null, fieldId: at.fieldId ?? null };
    if (plannerRefusal(e)) return { ...where, reasonId: String(e.code), reason: String(e.message || FAILURE_REASONS.other) };
    const reasonId = migrationFailureReason(err);
    const problem: MoveProblem = { ...where, reasonId, reason: FAILURE_REASONS[reasonId] || FAILURE_REASONS.other };
    const code = String(e.sqlState ?? e.code ?? '');
    if (code.startsWith('42') && typeof e.message === 'string' && e.message) problem.detail = e.message.slice(0, MAX_DETAIL);
    return problem;
}

/** `table.field: reason (detail)`: one line of the log and of the recorded message. */
export function problemLine(p: MoveProblem): string {
    const where = p.field ? `${p.table}.${p.field}` : p.table;
    return `${where}: ${p.reason}${p.detail ? ` (${p.detail})` : ''}`;
}

/** The message of a refused move: every problem on its own line part. */
export function refusedMessage(problems: MoveProblem[]): string {
    const lines = problems.slice(0, MAX_PROBLEMS).map(problemLine);
    const more = problems.length > MAX_PROBLEMS ? `; and ${problems.length - MAX_PROBLEMS} more` : '';
    return `Postgres refused ${problems.length === 1 ? 'a field' : `${problems.length} fields`} of this app: ${lines.join('; ')}${more}`;
}

/** The move of an app was refused, for the fields (or tables) in `problems`. */
export class MoveRefusedError extends Error {
    readonly code = 'move_refused';
    readonly problems: MoveProblem[];

    constructor(problems: MoveProblem[], opts: { message?: string; cause?: unknown } = {}) {
        super(opts.message || refusedMessage(problems), opts.cause === undefined ? undefined : { cause: opts.cause });
        this.name = 'MoveRefusedError';
        this.problems = problems.slice(0, MAX_PROBLEMS);
    }
}

/** The problems an error carries (a refused move), else none. */
export function problemsOf(err: unknown): MoveProblem[] {
    const list = err && typeof err === 'object' ? (err as { problems?: unknown }).problems : null;
    return Array.isArray(list) ? list as MoveProblem[] : [];
}

const textOr = <T,>(v: unknown, fallback: T): string | T => (typeof v === 'string' ? v : fallback);

/** One stored entry as a problem, or null when it does not have the shape. */
function problemFrom(item: unknown): MoveProblem | null {
    if (!item || typeof item !== 'object') return null;
    const p = item as Record<string, unknown>;
    if (typeof p.table !== 'string' || typeof p.reasonId !== 'string' || typeof p.reason !== 'string') return null;
    const problem: MoveProblem = {
        table: p.table, tableId: textOr(p.tableId, ''),
        field: textOr(p.field, null), fieldId: textOr(p.fieldId, null),
        reasonId: p.reasonId, reason: p.reason,
    };
    if (typeof p.detail === 'string' && p.detail) problem.detail = p.detail.slice(0, MAX_DETAIL);
    return problem;
}

/** A stored list as problems: only entries with the shape, never more than MAX_PROBLEMS. */
export function parseProblems(value: unknown): MoveProblem[] {
    let raw = value;
    if (typeof raw === 'string') {
        try { raw = JSON.parse(raw); } catch { return []; }
    }
    if (!Array.isArray(raw)) return [];
    const out: MoveProblem[] = [];
    for (const item of raw) {
        const problem = problemFrom(item);
        if (problem) out.push(problem);
        if (out.length >= MAX_PROBLEMS) break;
    }
    return out;
}

/**
 * A problem in the shape a refused model save answers (422 migration_failed `failure`), so the
 * editor words it as it words a refused save (agent-hub migrationFailureMessage.ts).
 */
export function failureOf(p: MoveProblem): { tableId: string; table: string; fieldId: string; field: string; kind: 'move'; reason: string; message: string; code: string } {
    return {
        tableId: p.tableId, table: p.table, fieldId: p.fieldId || '', field: p.field || '',
        kind: 'move', reason: p.reasonId, message: p.reason, code: '',
    };
}
