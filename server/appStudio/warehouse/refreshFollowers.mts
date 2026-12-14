/**
 * Which model tables refresh after a table they read changed (refreshRun.mts runs the refresh).
 *
 * AFTER A LOAD (`queueAfterLoad`) or A SWAP: the model tables with `refresh: "after_upstream"` that read
 * the table straight are queued, and so are the ones no refresh ever filled: an app that arrived with
 * model tables (an import, a template) fills them once its source has loaded. A chain refreshes one
 * table after the other, over every hop.
 *
 * AFTER AN ERASE (`queueAfterErase`): the erase took rows out of every model table that reads the raw
 * table, and emptied the ones whose rows are no rows of it (a group, a union). Every model table that
 * reads it straight is queued with the trigger `erase`, a table with `refresh: "manual"` too: the
 * erase emptied it, not its owner, so it is filled again without the person; the chain above follows
 * hop by hop.
 */

import type { DataJobQueue } from '../../stores/studioAppData/dataJobQueue.mts';
import { directReadersOf } from './modelCopies.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The app of a refresh, as far as its followers need it. */
type FollowerApp = { id: string; organizationId?: string | null };

/** The model tables no refresh ever filled (an app just installed): the first rows of their input fill them, whatever their refresh. */
async function unfilledTables(app: FollowerApp, listRuns: DataJobQueue['listRuns'] | undefined): Promise<(tableId: string) => boolean> {
    if (!listRuns) return () => false;
    const runs = await listRuns(app.id, { kind: 'refresh', limit: 200 });
    const filled = new Set(runs.filter((r) => r.status === 'done').map((r) => r.tableId));
    return (tableId) => !filled.has(tableId);
}

/**
 * Queue the refresh of the model tables that read table `tableId` straight: those with
 * `refresh: "after_upstream"`, and those no refresh has filled yet; after an erase (`erase`) every
 * one of them, with the trigger `erase`.
 */
export async function queueFollowers(app: FollowerApp, model: unknown, tableId: string, enqueue: DataJobQueue['enqueue'], o: { listRuns?: DataJobQueue['listRuns']; erase?: boolean } = {}): Promise<number> {
    let n = 0;
    const erase = o.erase === true;
    const readers = directReadersOf(model, tableId);
    const unfilled = readers.length && !erase ? await unfilledTables(app, o.listRuns) : () => false;
    for (const table of readers) {
        const recipe = isObject(table.recipe) ? table.recipe : {};
        if (!erase && recipe.refresh !== 'after_upstream' && !unfilled(String(table.id))) continue;
        await enqueue({ appId: app.id, orgId: app.organizationId ?? null, tableId: String(table.id), kind: 'refresh', lane: 'write', trigger: erase ? 'erase' : 'upstream' });
        n++;
    }
    return n;
}

/** After an erase of raw table `rawId`: queue the refresh of every model table that reads it straight (the header). */
export async function queueAfterErase(app: FollowerApp, model: unknown, rawId: string, queue: Pick<DataJobQueue, 'enqueue'>): Promise<number> {
    return queueFollowers(app, model, rawId, (input) => queue.enqueue(input), { erase: true });
}

/** After a load of raw table `rawId` changed rows: queue the refresh of the model tables that follow it. */
export async function queueAfterLoad(app: FollowerApp, model: unknown, rawId: string, queue: Pick<DataJobQueue, 'enqueue'> & Partial<Pick<DataJobQueue, 'listRuns'>>): Promise<number> {
    return queueFollowers(app, model, rawId, (input) => queue.enqueue(input), { listRuns: queue.listRuns ? (id, o) => (queue.listRuns as DataJobQueue['listRuns'])(id, o) : undefined });
}
