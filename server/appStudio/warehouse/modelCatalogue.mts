/**
 * What the app's schema itself says about its model tables, for the views (modelTables.mts,
 * activity.mts): the next tables a refresh left (rows a check held back, or one being filled).
 * Which tables are stored per month, and in how many parts: monthParts.mts monthlyTables.
 */

type Obj = Record<string, unknown>;

/** The next tables in the app's schema; none when the catalogue cannot be read. */
export async function nextTables<A>(app: A, deps: { read(app: A, sql: string, params: unknown[]): Promise<Obj[]> }): Promise<Set<string>> {
    const rows = await deps.read(app, "SELECT tablename AS name FROM pg_catalog.pg_tables WHERE schemaname = current_schema() AND starts_with(tablename, '_bf_next_')", []).catch(() => [] as Obj[]);
    return new Set(rows.map((r) => String(r.name)));
}
