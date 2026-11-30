/**
 * The projects a person pinned to the sidebar, on `project_sidebar_pins` (stores/ddl/project-sidebar-pins-2026-11.js).
 * The Pinned section of the sidebar lists them, oldest pin first, so a new pin goes to the end and nothing jumps.
 *
 * A person's own shortcut: keyed on (user, project), read only for the person asking. Whether they may open the
 * project is not this store's question; the route pins only a project the person has a role on, and the list the
 * sidebar shows is the person's own project list, so a pin on a project they lost never shows.
 *
 * At most MAX_PINS per person: the sidebar stays a sidebar.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

/** Pins per person. */
export const MAX_PINS = 20;

export interface ProjectSidebarPins {
    /** The ids of the projects this person pinned, oldest pin first. */
    listForUser(userId: string): Promise<string[]>;
    /** Pin or unpin; false when pinning would pass MAX_PINS. */
    setPinned(userId: string, projectId: string, pinned: boolean): Promise<boolean>;
}

export function makeProjectSidebarPins(db: Queryable, { ready = async () => {} }: { ready?: () => Promise<unknown> } = {}): ProjectSidebarPins {
    return {
        async listForUser(userId) {
            await ready();
            const { rows } = await db.query('SELECT project_id FROM project_sidebar_pins WHERE user_id = $1 ORDER BY created_at, project_id', [userId]);
            return rows.map((r) => String(r.project_id));
        },
        async setPinned(userId, projectId, pinned) {
            await ready();
            if (!pinned) {
                await db.query('DELETE FROM project_sidebar_pins WHERE user_id = $1 AND project_id = $2', [userId, projectId]);
                return true;
            }
            // One statement, so two pins at once cannot pass the cap: the row is written only while fewer than
            // MAX_PINS others exist; a pin that is already there stays as it was.
            const { rows } = await db.query(
                `INSERT INTO project_sidebar_pins (user_id, project_id)
                 SELECT $1, $2 WHERE (SELECT COUNT(*) FROM project_sidebar_pins WHERE user_id = $1 AND project_id <> $2) < $3
                 ON CONFLICT (user_id, project_id) DO NOTHING
                 RETURNING project_id`,
                [userId, projectId, MAX_PINS],
            );
            if (rows.length > 0) return true;
            const { rows: existing } = await db.query('SELECT 1 FROM project_sidebar_pins WHERE user_id = $1 AND project_id = $2', [userId, projectId]);
            return existing.length > 0;
        },
    };
}

type RealDb = { pool: Queryable; exec: (sql: string) => Promise<unknown> };
type StoreInit = { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };
const realDb = (): RealDb => nodeRequire('../db.js') as RealDb;

/** The schema init (ledgered, memoised); storeModules.js starts it at boot. After projectStore: the table refers to projects. */
export const initDB: () => Promise<void> = (nodeRequire('./lib/storeInit.js') as StoreInit).makeStoreInit('ProjectSidebarPinsStore', async () => {
    await (nodeRequire('./projectStore.js') as { initDB: () => Promise<unknown> }).initDB();
    const { PROJECT_SIDEBAR_PINS_DDL } = nodeRequire('./ddl/project-sidebar-pins-2026-11.js') as { PROJECT_SIDEBAR_PINS_DDL: readonly string[] };
    const db = realDb();
    for (const sql of PROJECT_SIDEBAR_PINS_DDL) await db.exec(sql);
});

let defaultStore: ProjectSidebarPins | null = null;

/** The store on the server's pool. */
export function projectSidebarPins(): ProjectSidebarPins {
    if (!defaultStore) defaultStore = makeProjectSidebarPins({ query: (sql, params) => realDb().pool.query(sql, params) }, { ready: initDB });
    return defaultStore;
}
