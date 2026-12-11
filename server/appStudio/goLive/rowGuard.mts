/**
 * The row guard of a data model migration: per table the plan restructures, the number of rows and
 * a checksum over their ids, before and after the plan, in the save's own transaction. A table that
 * has fewer rows or other ids afterwards, while no removal of it was planned, rolls the whole save
 * back with 409 `migration_row_loss` (./migrationGuard.mts throws it). Only counts and table keys
 * are ever named; a row value never.
 *
 * The tables are locked against writers (SHARE ROW EXCLUSIVE) before they are counted, so a write
 * of the live version cannot move a count between the two looks: the migration's own ALTER TABLE
 * locks them more strongly a moment later anyway. Postgres only.
 */

type Obj = Record<string, unknown>;
export interface Queryable { query(sql: string, params?: unknown[]): Promise<{ rows: Obj[] }> }

export type GuardTable = { id: string; before: string; after: string };
export type RowTally = { n: number; sum: string };
export type RowLoss = { tableId: string; table: string; before: number; after: number; idsChanged: boolean };

export const quoteIdent = (name: string): string => `"${String(name).replace(/"/g, '""')}"`;
export const qualified = (schema: string, name: string): string => `${quoteIdent(schema)}.${quoteIdent(name)}`;

/** Whether a table exists in the schema. */
export async function tableExists(client: Queryable, schema: string, name: string): Promise<boolean> {
    const { rows } = await client.query('SELECT to_regclass($1) IS NOT NULL AS present', [qualified(schema, name)]);
    return rows[0]?.present === true;
}

async function tally(client: Queryable, ref: string): Promise<RowTally> {
    const { rows } = await client.query(`SELECT COUNT(*)::bigint AS n, COALESCE(SUM(hashtext(id::text)::bigint), 0)::text AS sum FROM ${ref}`);
    return { n: Number(rows[0]?.n) || 0, sum: String(rows[0]?.sum ?? '0') };
}

/** Locks and counts the tables as they are now (by their key before the plan). */
export async function countBefore(client: Queryable, schema: string, tables: readonly GuardTable[]): Promise<Map<string, RowTally>> {
    const out = new Map<string, RowTally>();
    for (const t of tables) {
        if (!await tableExists(client, schema, t.before)) continue;
        const ref = qualified(schema, t.before);
        await client.query(`LOCK TABLE ${ref} IN SHARE ROW EXCLUSIVE MODE`);
        out.set(t.id, await tally(client, ref));
    }
    return out;
}

/** The tables that lost rows (or whose ids changed) between `before` and now (by their key after the plan). */
export async function lossesAfter(client: Queryable, schema: string, tables: readonly GuardTable[], before: Map<string, RowTally>): Promise<RowLoss[]> {
    const out: RowLoss[] = [];
    for (const t of tables) {
        const was = before.get(t.id);
        if (!was) continue;
        const now = await tableExists(client, schema, t.after) ? await tally(client, qualified(schema, t.after)) : { n: 0, sum: '0' };
        const lost = now.n < was.n;
        const idsChanged = now.n === was.n && now.sum !== was.sum;
        if (lost || idsChanged) out.push({ tableId: t.id, table: t.after, before: was.n, after: now.n, idsChanged });
    }
    return out;
}

/** The sentence of the refusal: table keys and counts only. */
export function rowLossMessage(losses: readonly RowLoss[]): string {
    const parts = losses.map((l) => (l.idsChanged
        ? `"${l.table}" kept ${l.after} rows but not the same ones`
        : `"${l.table}" would go from ${l.before} to ${l.after} rows`));
    return `This data model change was undone, because no part of it removes rows and yet ${parts.join('; ')}. Nothing was saved.`;
}
