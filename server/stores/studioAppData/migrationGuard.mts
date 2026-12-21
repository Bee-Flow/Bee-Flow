/**
 * The guard around the migration of a data model save (stores/studioAppData/dataModel.js): row
 * counts before and after, restore points of what the save removes, and the values a restore puts
 * back. The guard itself (appStudio/goLive/migrationGuard.mts) is installed from boot
 * (boot/lateBoundPorts.js): this store imports nothing of appStudio. Without it (a store test) a
 * save migrates as before; a test hands in its own through `io.guardMigration`.
 */

export type MigrationGuard = { after: () => Promise<{ restorePoints: unknown[]; restored: number }> };
export type GuardFn = (input: Record<string, unknown>) => Promise<MigrationGuard | null>;

let guard: GuardFn | null = null;

type ModelClient = { query: (sql: string, values: string[]) => Promise<{ rows: { project_id: string | null }[] }> };

/** Publication takes FOR UPDATE. SQLite persists its blob checksum through another
 * connection during this transaction. FOR KEY SHARE excludes publication and
 * deletion but lets that non-key update finish. The advisory lock serialises
 * simultaneous SQLite saves even before the first metadata row exists. */
export async function lockModelOwner(client: ModelClient, appId: string, ownerId: string, pg: boolean) {
    if (!pg) await client.query("SELECT pg_advisory_xact_lock(hashtext('studio/model'), hashtext($1))", [appId]);
    const lock = pg ? 'FOR UPDATE' : 'FOR KEY SHARE';
    return client.query(`SELECT project_id FROM studio_apps WHERE id = $1 AND user_id = $2 ${lock}`, [appId, ownerId]);
}

export function setMigrationGuard(fn: GuardFn | null): void {
    guard = fn;
}

/** The installed guard over the save's input (null: nothing to guard). `own`: a test's own guard. */
export async function guardMigration(input: Record<string, unknown>, own?: GuardFn | null): Promise<MigrationGuard | null> {
    const fn = own || guard;
    return fn ? fn(input) : null;
}
