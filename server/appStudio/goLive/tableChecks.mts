/**
 * The checks of the model tables (`tables[].checks[]`, warehouse/modelChecks.mts) as a line of their
 * own beside the tests: in the result of a test round and in the check before publication. A check is
 * not a test: it asks something of the rows a refresh built, so what is shown here is how the LAST
 * refresh of each table with checks ended, in counts and the sentence of the run (never a row). It never
 * changes the verdict of a round or the outcome of the check before publication; a red line is said
 * and nothing more.
 *
 *   ok          the last refresh passed every check
 *   warned      it passed, a "warn" check failed (the new rows took the table's place)
 *   held        a "block" check (or the comparison of a changed recipe) holds the new rows, and they
 *               still wait for the owner (the next table is there: the model panel's rule)
 *   never_run   the table was not refreshed yet
 */

import { createRequire } from 'node:module';

import { nextTableName } from '../../core/dataEngine/dataModel/warehouseWords.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type CheckStatus = 'ok' | 'warned' | 'held' | 'never_run';
export type CheckLine = { table: string; name: string; checks: number; status: CheckStatus; text: string | null; at: string | null };

type Run = { tableId: string; status: string; errorCode: string | null; error: string | null; endedAt: string | null };
type RunReader = (appId: string, o: { kind: string; limit: number }) => Promise<Run[]>;
export type CheckApp = { id: string; userId: string };
/** The next tables in the app's schema (`_bf_next_<tableId>`): where held rows wait. */
type NextReader = (app: CheckApp) => Promise<ReadonlySet<string>>;

/** The next tables of the app's schema, read as the model panel reads them (warehouse/modelTables.mts). */
async function realNextTables(app: CheckApp): Promise<ReadonlySet<string>> {
    const db = nodeRequire('../../stores/studioAppDbStore') as { query: (o: string, a: string, s: string, p: unknown[], opts: { kind: string }) => Promise<{ rows: Obj[] }> };
    const { rows } = await db.query(app.userId, app.id, "SELECT tablename AS name FROM pg_catalog.pg_tables WHERE schemaname = current_schema() AND starts_with(tablename, '_bf_next_')", [], { kind: 'preview' });
    return new Set(rows.map((r) => String(r.name)));
}

/**
 * The line of one table, by the rule of the model panel: its rows are held while its newest run held
 * them and its next table is still there. Once the owner turned them down (or a later refresh dropped
 * them), the line is how the newest refresh that swapped ended.
 */
function lineStatus(mine: readonly Run[], nextExists: boolean): { status: CheckStatus; run: Run | undefined } {
    if (mine[0]?.errorCode === 'check_held' && nextExists) return { status: 'held', run: mine[0] };
    const done = mine.find((r) => r.status === 'done');
    if (!done) return { status: 'never_run', run: undefined };
    return { status: done.errorCode === 'check_warned' ? 'warned' : 'ok', run: done };
}

/** One line per model table that has checks. Never throws: without a queue there are no lines. */
export async function tableCheckLines(app: CheckApp, model: unknown, read?: RunReader, next: NextReader = realNextTables): Promise<CheckLine[]> {
    const tables = (isObject(model) && Array.isArray(model.tables) ? model.tables : []).filter(isObject)
        .filter((t) => t.layer === 'model' && Array.isArray(t.checks) && t.checks.length > 0);
    if (!tables.length) return [];
    try {
        const queue = nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts');
        const runs = await (read ?? ((id, o) => queue.dataJobQueue().listRuns(id, o)))(app.id, { kind: 'refresh', limit: 200 });
        const nextTables = runs.some((r) => r.errorCode === 'check_held') ? await next(app) : new Set<string>();
        return tables.map((t) => {
            // Runs come newest first.
            const { status, run } = lineStatus(runs.filter((r) => r.tableId === t.id), nextTables.has(nextTableName(String(t.id))));
            return {
                table: String(t.name ?? t.key), name: String(t.key), checks: (t.checks as unknown[]).length, status,
                text: status === 'warned' || status === 'held' ? run?.error ?? null : null, at: run?.endedAt ?? null,
            };
        });
    } catch {
        return [];
    }
}
