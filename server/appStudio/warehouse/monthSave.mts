/**
 * A data model save and a table stored per month (monthParts.mts). Postgres refuses to change the type
 * of, or to drop, the column a table is partitioned by. So before the save's plan runs (the engine's
 * `beforePlan`, in the save's own transaction: stores/studioAppData/migrationPreview.mts), a model table
 * stored per month whose date field the save retypes or removes goes back to plain storage: one copy of
 * its rows into a plain table with the same columns and indexes, under the same name. Its next refresh
 * is whole (the table is a new one, refreshParts.mts `replaced`) and decides its storage again, by the
 * date the model then has.
 *
 * WHY NOT REFUSE THE SAVE. The owner could not act on that refusal: which date a table is stored by
 * follows its measures, not a setting the owner sees, and the change usually comes from the recipe.
 * A rename of the field is no problem (Postgres renames a partition column), and a table that leaves
 * the model is dropped whole; both go as they are.
 */

import { createRequire } from 'node:module';

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { convertName, monthlyBy } from './monthParts.mts';
import type { Run } from './shadowSwap.mts';

const nodeRequire = createRequire(import.meta.url);
const { pgType } = nodeRequire('../../core/dataEngine/dataModel/ddl') as { pgType: (f: unknown) => string };

type Obj = Record<string, unknown>;
type Client = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Obj[] }> };
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const qi = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const fieldsOf = (t: Obj | undefined): Obj[] => (t && Array.isArray(t.fields) ? t.fields.filter(isObject) : []);

/** The client of the save as a Run (`?` placeholders, as the warehouse writes its statements). */
function runOf(client: Client): Run {
    return async (sql, params = []) => {
        let n = 0;
        const res = await client.query(sql.replace(/\?/g, () => `$${++n}`), params);
        return { rows: res.rows, changes: 0 };
    };
}

/** Whether the save keeps the column `key` of the model table `before` as `after` has it (same type). */
function keepsColumn(before: Obj, after: Obj, key: string): boolean {
    const was = fieldsOf(before).find((f) => f.key === key);
    if (!was) return true;
    const now = fieldsOf(after).find((f) => f.id === was.id);
    return !!now && pgType(now) === pgType(was);
}

/** `key`, a table stored per month, stored plain instead: its columns, rows and indexes (plain ones; its next refresh makes the keys again). */
export async function livePlain(run: Run, tableId: string, key: string): Promise<void> {
    const staging = convertName(tableId);
    const { rows: indexes } = await run(
        'SELECT pg_catalog.pg_get_indexdef(i.indexrelid) AS def FROM pg_catalog.pg_index i WHERE i.indrelid = to_regclass(?) ORDER BY i.indexrelid',
        [qi(key)],
    );
    await run(`DROP TABLE IF EXISTS ${qi(staging)}`);
    await run(`CREATE TABLE ${qi(staging)} (LIKE ${qi(key)} INCLUDING DEFAULTS)`);
    await run(`INSERT INTO ${qi(staging)} SELECT * FROM ${qi(key)}`);
    await run(`DROP TABLE ${qi(key)}`);
    await run(`ALTER TABLE ${qi(staging)} RENAME TO ${qi(key)}`);
    // The definition of an index of a partitioned table reads `ON ONLY <table>`; on the plain one it is `ON <table>`.
    for (const ix of indexes) await run(String(ix.def).replace(' ON ONLY ', ' ON '));
    await run(`ANALYZE ${qi(key)}`);
}

/**
 * The engine's step before the plan of a save from `previous` to `next` (the header): answers the keys
 * of the tables it put back to plain storage.
 */
export function plainBeforePlan(previous: unknown, next: unknown): (client: Client) => Promise<string[]> {
    return async (client) => {
        const run = runOf(client);
        const after = new Map(tablesOf(next).map((t) => [t.id, t]));
        const done: string[] = [];
        for (const t of tablesOf(previous).filter(isModelTable)) {
            const now = after.get(t.id);
            if (!now) continue;
            const by = await monthlyBy(run, String(t.key));
            if (!by || keepsColumn(t, now, by.key)) continue;
            await livePlain(run, String(t.id), String(t.key));
            done.push(String(t.key));
        }
        return done;
    };
}
