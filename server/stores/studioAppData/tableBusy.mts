/**
 * A data model change that restructures a table while something is writing into it is refused
 * with 409 `table_busy` (stores/studioAppData/dataModel.js saveDataModelTx). Something writes into
 * a table while a long job over it runs (studio_app_table_jobs, tableJobs.mts) or a connector sync
 * fills it (studio_app_connector_sync, connectorSync.js): a column dropped, renamed or converted
 * under such a run, or a table rebuilt, loses its writes or fails it halfway.
 *
 * Only the statements of the plan that are not additive count (additiveStatements.mts): a new
 * table, a new optional column or a new index changes nothing a running write depends on. A run
 * that stopped beating is not running: the same leases as the stores that own them.
 */

import { createRequire } from 'node:module';
import { isAdditiveStatement } from './additiveStatements.mts';
import { STALE_SECONDS } from './tableJobs.mts';

const nodeRequire = createRequire(import.meta.url);

type ModelTable = { id?: unknown; key?: unknown };
type SyncChild = { tableId?: unknown };
type ModelConnector = { id?: unknown; sync?: { tableId?: unknown; children?: unknown } | null };
export type BusyModel = { tables?: unknown; connectors?: unknown };
type Queryable = { query: (sql: string, params: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> };

/** A connector sync that has not beaten for this long is no longer running: the claim's own lease. */
const syncLeaseSeconds = (): number => (nodeRequire('./connectorSync.js') as { SYNC_STALE_MS: number }).SYNC_STALE_MS / 1000;

const tablesOf = (model: BusyModel): ModelTable[] => (Array.isArray(model.tables) ? model.tables : []).filter((t): t is ModelTable => !!t && typeof t === 'object');
const connectorsOf = (model: BusyModel): ModelConnector[] => (Array.isArray(model.connectors) ? model.connectors : []).filter((c): c is ModelConnector => !!c && typeof c === 'object');

/** The double-quoted identifiers of one SQL statement, `""` read as one quote. */
export function quotedNames(sql: string): string[] {
    const names: string[] = [];
    let at = sql.indexOf('"');
    while (at !== -1) {
        let name = '';
        let i = at + 1;
        for (; i < sql.length; i += 1) {
            if (sql[i] !== '"') { name += sql[i]; continue; }
            if (sql[i + 1] === '"') { name += '"'; i += 1; continue; }
            break;
        }
        names.push(name);
        at = sql.indexOf('"', i + 1);
    }
    return names;
}

/**
 * The keys of the CURRENT tables a plan restructures: named in a statement that is not additive.
 * A name the table shares with a column of another table counts too: refusing a change that
 * could have gone ahead, while a run writes, is the safe side.
 */
export function restructuredTables(statements: readonly unknown[], current: BusyModel): string[] {
    const keys = new Set(tablesOf(current).map((t) => t.key).filter((k): k is string => typeof k === 'string' && k !== ''));
    const hit = new Set<string>();
    for (const stmt of statements) {
        if (isAdditiveStatement(stmt)) continue;
        for (const name of quotedNames(String(stmt))) if (keys.has(name)) hit.add(name);
    }
    return [...hit];
}

/** The table keys a connector fills: its own table and its child tables. */
function syncedKeys(connector: ModelConnector | undefined, keyOfId: Map<unknown, string>): string[] {
    const sync = connector?.sync;
    if (!sync || typeof sync !== 'object') return [];
    const children = Array.isArray(sync.children) ? (sync.children as SyncChild[]) : [];
    return [sync.tableId, ...children.map((c) => c?.tableId)].map((id) => keyOfId.get(id)).filter((k): k is string => !!k);
}

/**
 * Which of `keys` a running job or sync of the app writes into now. Read on the save's own
 * client, inside its transaction.
 */
export async function busyTables(client: Queryable, appId: string, current: BusyModel, keys: readonly string[]): Promise<string[]> {
    if (!keys.length) return [];
    const wanted = new Set(keys);
    const keyOfId = new Map<unknown, string>(tablesOf(current).filter((t) => typeof t.key === 'string').map((t) => [t.id, t.key as string]));
    const connectors = new Map<unknown, ModelConnector>(connectorsOf(current).map((c) => [c.id, c]));
    const busy = new Set<string>();

    const jobs = await client.query(
        `SELECT table_id FROM studio_app_table_jobs
          WHERE app_id = $1 AND status = 'running' AND heartbeat_at >= NOW() - make_interval(secs => $2)`,
        [appId, STALE_SECONDS],
    );
    for (const row of jobs.rows) {
        const key = keyOfId.get(row.table_id);
        if (key && wanted.has(key)) busy.add(key);
    }

    const syncs = await client.query(
        `SELECT connector_id, table_key FROM studio_app_connector_sync
          WHERE app_id = $1 AND status = 'running' AND started_at >= NOW() - make_interval(secs => $2)`,
        [appId, syncLeaseSeconds()],
    );
    for (const row of syncs.rows) {
        const filled = [...syncedKeys(connectors.get(row.connector_id), keyOfId), ...(typeof row.table_key === 'string' ? [row.table_key] : [])];
        for (const key of filled) if (wanted.has(key)) busy.add(key);
    }
    return [...busy];
}

/** The sentence of a refusal. Names only the tables, never a value of a row. */
export function tableBusyMessage(keys: readonly string[]): string {
    const list = keys.map((k) => `"${k}"`).join(', ');
    return `${keys.length === 1 ? 'Table' : 'Tables'} ${list} ${keys.length === 1 ? 'is' : 'are'} being filled by a running job or sync. Save this change once it has finished.`;
}
