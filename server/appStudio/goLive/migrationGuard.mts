/**
 * The guard around the migration of a data model save, in the save's own transaction on Postgres
 * (installed from boot into stores/studioAppData/migrationGuard.js; the store imports nothing of
 * appStudio):
 *
 *   before the plan  the tables the plan restructures are locked and counted (./rowGuard.mts), and
 *                    every column or table the save removes is copied into its restore point
 *                    (./restorePoints.mts)
 *   after the plan   a table with fewer rows, or other ids, than before rolls the whole save back
 *                    with 409 `migration_row_loss`; a save that puts a removal back fills its values
 *
 * A table the save removes is not guarded (its loss is planned, and its rows are in the restore
 * point). On SQLite, or for an app without a schema yet, the guard does nothing.
 *
 * `client` is the client that runs the plan: the app database's transaction when app data has a
 * database of its own (stores/appDataDb.mts), else the save's core transaction. Counting, locking
 * and the restore tables go through it; `core` (default: `client`) records the points in the core
 * database (stores/studioAppData/restorePointStore.mts).
 */

import { createRequire } from 'node:module';
import { migrationPolicy } from '../../stores/lib/businessRules/lifecycle.mts';
import { beginPolicyChange, checkPgRestore } from '../../stores/lib/appRuleTransactions.mts';
import { countBefore, lossesAfter, rowLossMessage } from './rowGuard.mts';
import type { GuardTable, Queryable } from './rowGuard.mts';
import { appSchemaOf, createRestorePoints, fillRestored } from './restorePoints.mts';
import type { MadePoint, RestoreRequest } from './restorePoints.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type GuardInput = {
    client: Queryable; core?: Queryable | null; appId: string; ownerId: string; currentModel: unknown; model: unknown;
    statements: readonly unknown[]; nextVersion: number; isPg: boolean; actorId?: string | null;
    restore?: readonly RestoreRequest[] | null;
    /** The save converts types in place and clears what does not fit (convertTypes, onUnconvertible 'clear'). */
    clears?: boolean;
};
export type GuardDone = { restorePoints: MadePoint[]; restored: number };
export type Guard = { after: () => Promise<GuardDone> };

const tablesOf = (model: unknown): Obj[] => {
    const list = model && typeof model === 'object' && Array.isArray((model as Obj).tables) ? (model as Obj).tables as unknown[] : [];
    return list.filter((t): t is Obj => !!t && typeof t === 'object' && typeof (t as Obj).id === 'string' && typeof (t as Obj).key === 'string');
};
const physical = (t: Obj): boolean => t.source === undefined || t.source === null;

/** The tables to count: in both models, physical in both, and restructured by the plan. */
export function guardTables(current: unknown, next: unknown, statements: readonly unknown[]): GuardTable[] {
    const { restructuredTables } = nodeRequire('../../stores/studioAppData/tableBusy.mts') as typeof import('../../stores/studioAppData/tableBusy.mts');
    const touched = new Set(restructuredTables(statements, current as { tables?: unknown }));
    const after = new Map(tablesOf(next).map((t) => [t.id, t]));
    const out: GuardTable[] = [];
    for (const t of tablesOf(current)) {
        const nt = after.get(t.id);
        if (!nt || !physical(t) || !physical(nt) || !touched.has(String(t.key))) continue;
        out.push({ id: String(t.id), before: String(t.key), after: String(nt.key) });
    }
    return out;
}

const httpError = () => nodeRequire('../../core/http/errors') as { HttpError: new (s: number, c: string, m: string, d?: unknown) => Error };

/** See the header. Answers null when there is nothing to guard. */
export async function guardMigration(input: GuardInput): Promise<Guard | null> {
    if (!input.isPg) return null;
    const { client, appId } = input;
    const core = input.core || client;
    const schema = appSchemaOf(appId);
    const policy = migrationPolicy(input.currentModel, input.model);
    if (policy) await beginPolicyChange(client, appId);
    const { rows } = await client.query('SELECT to_regnamespace($1) IS NOT NULL AS present', [`"${schema.replace(/"/g, '""')}"`]);
    if (rows[0]?.present !== true) return null;
    const tables = guardTables(input.currentModel, input.model, input.statements);
    const before = await countBefore(client, schema, tables);
    const restorePoints = await createRestorePoints({
        client, core, appId, current: input.currentModel, next: input.model, modelVersion: input.nextVersion - 1, actorId: input.actorId ?? input.ownerId,
        clears: input.clears === true,
    });
    return {
        after: async () => {
            const losses = await lossesAfter(client, schema, tables, before);
            if (losses.length) {
                const { HttpError } = httpError();
                throw new HttpError(409, 'migration_row_loss', rowLossMessage(losses), { tables: losses });
            }
            const restore = () => fillRestored(client, appId, input.model, input.restore ?? [], core);
            let restored = 0;
            if (input.restore?.length) restored = policy ? await checkPgRestore(client, policy, schema, restore) : await restore();
            return { restorePoints, restored };
        },
    };
}

