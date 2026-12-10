/**
 * App Studio data model, migration planning on Postgres: the statements around
 * the row trigger that assigns a table's stored computed fields
 * (./storedComputedTrigger.mts). ./migrationComputedTrigger.mts decides, per
 * surviving table, whether its function is made again and whether its rows are
 * recomputed; this file pushes the statements, for ./migrationPlan.js:
 *
 *   dropTriggersFirst   step 0c, before any rename: the trigger of every table
 *                       whose function this plan makes again comes off. Until
 *                       step 4b the columns no longer match the function (a
 *                       renamed, retired or dropped column), and a statement of
 *                       the plan that writes rows (an autonumber backfill, a
 *                       conversion that clears values) would fail in it.
 *   prepareColumns      first thing of 4b: a column that is still a generated
 *                       column loses its expression (Postgres will not convert or
 *                       drop a column a generated column reads), and a stored
 *                       computed field without a column gets one.
 *   regenerateTriggers  last thing of 4b, after the drops, the conversions and
 *                       the adds with their checks: the function and the trigger
 *                       of the table as it is now, then one UPDATE that
 *                       recomputes every row when a value can have changed. A
 *                       table without stored computed fields loses its function.
 *   createTableTrigger  step 3: a new table's checks (one op per field, so a
 *                       refusal names its field), its function and its trigger.
 *                       Before the checks the same statement as prepareColumns:
 *                       nothing for a table that was just made, and what the
 *                       checks need for one the schema already had (a check is
 *                       an UPDATE of the field's column, which must be plain).
 *
 * Every statement is idempotent (IF EXISTS, OR REPLACE), so a replayed plan ends
 * in the same place. SQLite plans none of this.
 */

import { createRequire } from 'node:module';
import type { DepField, DepTable } from './computedDeps.mts';
import type { TableRebuild } from './migrationComputed.mts';
import {
    backfillSql, createTriggerSql, dropFunctionSql, dropTriggerSql, prepareColumnsSql, probeSql, storedFieldsInOrder, triggerFunction,
} from './storedComputedTrigger.mts';
import type { TriggerLine } from './storedComputedTrigger.mts';

const nodeRequire = createRequire(import.meta.url);

interface PlanTable { id: string; key: string; fields: DepField[]; [k: string]: unknown }
const rebuildSteps = nodeRequire('./migrationRebuild.js') as {
    survivingAlterable: (p: unknown) => Generator<[string, PlanTable, PlanTable]>;
    pushOp: (p: unknown, statements: string[], op: Record<string, unknown>) => number;
    opBase: (kind: string, reason: string, fields: { nt: PlanTable; ot: PlanTable | null; nf: DepField; of: DepField | null }) => Record<string, unknown>;
    isTriggerKept: (p: { dialect?: string }) => boolean;
};

/**
 * The trigger function a plan made for one table, for whoever maps a failure
 * back to a field: Postgres names the function and the line of the assignment
 * that failed, and `lines` says which field is assigned there. `backfillAt` is
 * the plan index of the UPDATE that recomputes the rows (-1: none).
 */
export interface PlannedTrigger {
    tableId: string;
    tableKey: string;
    name: string;
    lines: TriggerLine[];
    backfillAt: number;
}

export interface TriggerPlanContext {
    dialect?: string;
    plan: string[];
    rebuilds: Map<string, TableRebuild>;
    triggers: PlannedTrigger[];
}

/** The surviving tables whose function this plan makes again, with what was decided for them. */
function* regenerated(p: TriggerPlanContext): Generator<[PlanTable, PlanTable, NonNullable<TableRebuild['trigger']>]> {
    if (!rebuildSteps.isTriggerKept(p)) return;
    for (const [id, nt, ot] of rebuildSteps.survivingAlterable(p)) {
        const trigger = p.rebuilds.get(id)?.trigger;
        if (trigger && trigger.regenerate) yield [nt, ot, trigger];
    }
}

/** Step 0c: see the header. Under the key the table has before step 1 renames it. */
export function dropTriggersFirst(p: TriggerPlanContext): void {
    for (const [nt, ot] of regenerated(p)) p.plan.push(dropTriggerSql(nt.id, ot.key));
}

/** First thing of step 4b: see the header. */
export function prepareColumns(p: TriggerPlanContext): void {
    for (const [nt, , trigger] of regenerated(p)) p.plan.push(prepareColumnsSql(nt.key, trigger.kept));
}

/** The function and the trigger of a table as it is in the new model; remembers the function's lines. */
function pushFunctionAndTrigger(p: TriggerPlanContext, nt: PlanTable): PlannedTrigger | null {
    const fn = triggerFunction(nt as DepTable);
    if (!fn) return null;
    p.plan.push(fn.sql, createTriggerSql(nt as DepTable));
    const planned: PlannedTrigger = { tableId: nt.id, tableKey: nt.key, name: fn.name, lines: fn.lines, backfillAt: -1 };
    p.triggers.push(planned);
    return planned;
}

/** Last thing of step 4b: see the header. */
export function regenerateTriggers(p: TriggerPlanContext): void {
    for (const [nt, , trigger] of regenerated(p)) {
        const planned = pushFunctionAndTrigger(p, nt);
        if (!planned) {
            p.plan.push(dropFunctionSql(nt.id));
            continue;
        }
        if (!trigger.backfill) continue;
        planned.backfillAt = p.plan.length;
        p.plan.push(backfillSql(nt.key));
    }
}

/** Step 3, after the CREATE TABLE of a new table: see the header. */
export function createTableTrigger(p: TriggerPlanContext, nt: PlanTable): void {
    if (!rebuildSteps.isTriggerKept(p)) return;
    const stored = storedFieldsInOrder(nt as DepTable);
    if (!stored.length) return;
    // CREATE TABLE IF NOT EXISTS leaves a table the schema already has as it is: the checks need plain columns.
    p.plan.push(prepareColumnsSql(nt.key, stored));
    for (const field of stored) {
        rebuildSteps.pushOp(p, [probeSql(nt as DepTable, field)], {
            ...rebuildSteps.opBase('check', 'new', { nt, ot: null, nf: field, of: null }), storage: 'trigger',
        });
    }
    pushFunctionAndTrigger(p, nt);
}
