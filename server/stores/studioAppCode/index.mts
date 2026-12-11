/**
 * The code store on the server's database (./codeStore.mts), with its schema init (../ddl/studio-app-code-2026-12.js).
 * storeModules.js starts the init at boot, after studioAppStore: every table refers to studio_apps.
 */

import { createRequire } from 'node:module';
import { makeCodeStore, type CodeStore, type Queryable } from './codeStore.mts';

const nodeRequire = createRequire(import.meta.url);

type RealDb = { pool: Queryable; exec: (sql: string) => Promise<unknown> };
type StoreInit = { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };
const realDb = (): RealDb => nodeRequire('../../db.js') as RealDb;

/** The schema init (ledgered, memoised). */
export const initDB: () => Promise<void> = (nodeRequire('../lib/storeInit.js') as StoreInit).makeStoreInit('StudioAppCodeStore', async () => {
    await (nodeRequire('../studioAppStore.js') as { ready: Promise<unknown> }).ready;
    const { CODE_DDL } = nodeRequire('../ddl/studio-app-code-2026-12.js') as { CODE_DDL: readonly string[] };
    const db = realDb();
    for (const sql of CODE_DDL) await db.exec(sql);
});

let defaultStore: CodeStore | null = null;

/** The store on the server's pool. */
export function codeStore(): CodeStore {
    if (!defaultStore) defaultStore = makeCodeStore({ query: (sql, params) => realDb().pool.query(sql, params) }, { ready: initDB });
    return defaultStore;
}

/** For tests: use another store (null restores the default). */
export function _setCodeStore(store: CodeStore | null): void {
    defaultStore = store;
}
