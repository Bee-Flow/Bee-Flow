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

export function setMigrationGuard(fn: GuardFn | null): void {
    guard = fn;
}

/** The installed guard over the save's input (null: nothing to guard). `own`: a test's own guard. */
export async function guardMigration(input: Record<string, unknown>, own?: GuardFn | null): Promise<MigrationGuard | null> {
    const fn = own || guard;
    return fn ? fn(input) : null;
}
