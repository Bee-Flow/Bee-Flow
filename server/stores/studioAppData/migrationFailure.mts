/**
 * Why a migration statement failed, as a fixed reason id and sentence.
 *
 * The database's own message is only ever compared with its fixed wording and
 * is never passed on: it can quote row values. Which fields are involved comes
 * from the plan's op (the data model), never from the error text.
 */

import type { OpKind, PlanOp, PlanResult, PlannedTrigger } from './migrationPreview.mts';

export const FAILURE_REASONS: Readonly<Record<string, string>> = {
    division_by_zero: 'The expression divides by zero for at least one row.',
    invalid_value: 'At least one row holds a value the new column type cannot store.',
    unknown_column: 'The expression names a column the table does not have.',
    unknown_function: 'The expression calls a function this database does not have.',
    type_mismatch: 'The expression mixes types the database cannot combine.',
    duplicate_values: 'The field must be unique, but at least two rows would hold the same value.',
    dependent_computed: 'A stored computed field still reads this column, so the database will not change or drop it.',
    // SQLite only: on Postgres a stored computed field is a plain column a trigger assigns, which may do both.
    generated_chain: 'The database will not let a stored computed field read another stored computed field here.',
    not_deterministic: 'A stored computed field may only use functions that always give the same answer for the same row.',
    indexed_column: 'An index, trigger or view outside the data model still uses this column.',
    timeout: 'The change took longer than the database allows for one statement.',
    other: 'The database refused the change.',
};

/** SQLite names what broke after a DROP COLUMN: `error in table|index|trigger|view <name> after drop column: …`. */
function sqliteDropColumnFailure(msg: string): string | null {
    const lower = msg.toLowerCase();
    if (!lower.includes(' after drop column')) return null;
    return lower.startsWith('error in table ') ? 'dependent_computed' : 'indexed_column';
}

/** The reason of a SQLite message (SQLite has one error code for all of these). */
function sqliteMessageReason(msg: string): string | null {
    const dropped = sqliteDropColumnFailure(msg);
    if (dropped) return dropped;
    const lower = msg.toLowerCase();
    if (lower.includes('no such function') || lower.includes('unknown function')) return 'unknown_function';
    if (lower.includes('non-deterministic')) return 'not_deterministic';
    if (lower.includes('no such column')) return 'unknown_column';
    return null;
}

const CODE_REASONS: Readonly<Record<string, string>> = {
    '22012': 'division_by_zero',
    '22P02': 'invalid_value',
    '22003': 'invalid_value',
    '42703': 'unknown_column',
    '42804': 'type_mismatch',
    // No cast from the type the expression gives to the type of the field's column.
    '42846': 'type_mismatch',
    '23505': 'duplicate_values',
    unique_violation: 'duplicate_values',
    SQLITE_CONSTRAINT_UNIQUE: 'duplicate_values',
    '2BP01': 'dependent_computed',
    '57014': 'timeout',
};

/**
 * The database's own wording of an error. The engine may replace it with a sentence of its own
 * (a 42883 becomes "does not fit the type") and keep the database's error as `cause`.
 */
function databaseMessage(e: { message?: unknown; cause?: unknown }): string {
    const cause = (e.cause && typeof e.cause === 'object') ? e.cause as { message?: unknown } : null;
    return String((cause && typeof cause.message === 'string' ? cause.message : e.message) ?? '');
}

/**
 * The reason id of a migration statement error. The message is only ever
 * compared with the database's own fixed wording; it is never passed on.
 */
export function migrationFailureReason(err: unknown): string {
    const e = (err && typeof err === 'object') ? err as { code?: unknown; sqlState?: unknown; message?: unknown; cause?: unknown } : {};
    const code = String(e.sqlState ?? e.code ?? '');
    const msg = databaseMessage(e);
    const lower = msg.toLowerCase();
    if (CODE_REASONS[code]) return CODE_REASONS[code];
    // 42883 is "no such function" and "no such operator" alike; only the first says "function".
    if (code === '42883') return lower.startsWith('function ') ? 'unknown_function' : 'type_mismatch';
    // 42P17 is every invalid generated column: one that reads another, and one that is not immutable.
    if (code === '42P17') return lower.includes('immutable') ? 'not_deterministic' : 'generated_chain';
    return sqliteMessageReason(msg) || 'other';
}

export interface MigrationFailure {
    tableId: string;
    table: string;
    fieldId: string;
    field: string;
    kind: OpKind;
    reason: string;
    message: string;
    code: string;
    /**
     * dependent_computed: the stored computed fields that read the column;
     * generated_chain: the stored computed fields the expression reads. Field
     * keys from the data model, never text from the database.
     */
    dependents?: string[];
}

/** The model's own answer to "which fields" for a failure, or nothing. */
function failureDependents(op: PlanOp, reason: string): string[] {
    const keys = reason === 'dependent_computed' ? op.dependents : reason === 'generated_chain' ? op.reads : null;
    return Array.isArray(keys) ? keys.filter((k) => typeof k === 'string') : [];
}

/**
 * Where a stored computed field failed inside its table's trigger function on
 * Postgres: the function and the line of the assignment, as the engine read them
 * from the error's context (stores/lib/pgAppEngineHelpers.js computedTriggerSite).
 */
export interface ComputedTriggerSite { fn: string; line: number }

function triggerSiteOf(err: unknown): ComputedTriggerSite | null {
    const site = (err && typeof err === 'object') ? (err as { computedTrigger?: unknown }).computedTrigger : null;
    if (!site || typeof site !== 'object') return null;
    const { fn, line } = site as { fn?: unknown; line?: unknown };
    return typeof fn === 'string' && Number.isInteger(line) ? { fn, line: line as number } : null;
}

/** The field a trigger function assigns on a line, from the functions the plan made. */
function triggerField(site: ComputedTriggerSite | null, triggers: PlannedTrigger[] | undefined): { trigger: PlannedTrigger; fieldId: string; fieldKey: string } | null {
    const trigger = site ? (triggers || []).find((t) => t.name === site.fn) : undefined;
    const at = trigger && site ? trigger.lines.find((l) => l.line === site.line) : undefined;
    return trigger && at ? { trigger, fieldId: at.fieldId, fieldKey: at.fieldKey } : null;
}

/**
 * The op of the field whose assignment failed while the plan recomputed a
 * table's rows (the one UPDATE after its trigger function was made again): that
 * statement belongs to no single op, the failing line of the function names the
 * field. A field the plan did not report still gets an entry of its own.
 */
function recomputeOp(err: unknown, plan: PlanResult, statementIndex: number): PlanOp | undefined {
    const found = triggerField(triggerSiteOf(err), plan.triggers);
    if (!found || found.trigger.backfillAt !== statementIndex) return undefined;
    const { trigger, fieldId, fieldKey } = found;
    return plan.ops.find((o) => o.kind === 'recompute' && o.tableId === trigger.tableId && o.fieldId === fieldId) || {
        kind: 'recompute', reason: 'dependency', tableId: trigger.tableId, tableKey: trigger.tableKey, oldTableKey: trigger.tableKey,
        fieldId, fieldKey, oldFieldKey: fieldKey, first: statementIndex, last: statementIndex,
    };
}

/** The op a failing statement (or a failing probe, which names its op) belongs to. */
function failedOp(err: unknown, plan: PlanResult): PlanOp | undefined {
    const e = (err && typeof err === 'object') ? err as { migrationStatementIndex?: unknown; migrationOpIndex?: unknown } : {};
    const idx = e.migrationStatementIndex;
    if (Number.isInteger(idx)) {
        const n = idx as number;
        return plan.ops.find((o) => o.first >= 0 && o.first <= n && n <= o.last) || recomputeOp(err, plan, n);
    }
    return Number.isInteger(e.migrationOpIndex) ? plan.ops[e.migrationOpIndex as number] : undefined;
}

/**
 * The failure of an indexed statement (or of a probe, which names its op)
 * mapped onto its op, or null when no op owns it.
 */
export function migrationFailureFor(err: unknown, plan: PlanResult): MigrationFailure | null {
    const op = failedOp(err, plan);
    if (!op) return null;
    const reason = migrationFailureReason(err);
    const e = err as { sqlState?: unknown; code?: unknown };
    const failure: MigrationFailure = {
        tableId: op.tableId, table: op.tableKey, fieldId: op.fieldId, field: op.fieldKey,
        // The check of a new table's stored computed field is, to whoever reads the failure, that field not computing.
        kind: op.kind === 'check' ? 'recompute' : op.kind,
        reason, message: FAILURE_REASONS[reason], code: String(e.sqlState ?? e.code ?? ''),
    };
    const dependents = failureDependents(op, reason);
    if (dependents.length) failure.dependents = dependents;
    return failure;
}
