/**
 * What a data model save that touches the warehouse must pass (stores/studioAppData/dataModel.js
 * asks inside its transaction, before anything is written):
 *
 *   - a table keeps its layer: an ordinary table does not become raw or the other way round
 *     (its rows were written by another path); a new table in the layer is made instead
 *   - a NEW raw table, a new or changed load block, or new or changed `subjectFields` on any
 *     table needs the warehouse available to the
 *     organisation (the switch STUDIO_WH_ENABLED and, for a zero-knowledge organisation, the
 *     accepted declaration) and the app's data on Postgres (`engine_pg_required`)
 *
 *   - a NEW model table or a changed recipe needs the same (a refresh is warehouse work)
 *   - the access of an existing model table changes only in its panel, where the owner confirms it
 *     (modelAccess.mts): any other save that changes it is refused
 *
 * A save that leaves the warehouse words as they were passes whatever the switch says, so an app
 * whose warehouse was turned off can still be edited and its tables stay readable.
 */

import { createRequire } from 'node:module';

import { isModelTable, isRawTable, loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { modelAccessRefusal } from './modelAccess.mts';
import { pgEngineRefusal } from '../engineGate.mts';
import { changedConnections, resetConfirmationsIn, syncSchedulesIn } from './sourceState.mts';
import { warehouseAvailability, type Availability } from './warehouseSwitch.mts';

const nodeRequire = createRequire(import.meta.url);
// Key order does not count: a model read back from JSONB has its keys in another order than the one a client sends.
const { stableStringify } = nodeRequire('../../utils/stableJson') as { stableStringify: (v: unknown, o?: { undefined?: 'drop' | 'null' }) => string | undefined };
const same = (a: unknown, b: unknown): boolean => stableStringify(a, { undefined: 'drop' }) === stableStringify(b, { undefined: 'drop' });

type Obj = Record<string, unknown>;
type Client = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Obj[] }> };
export type SaveRefusal = { status: number; code: string; message: string; details?: unknown };

export interface SaveGateDeps {
    availability: (orgId: string | null) => Promise<Availability>;
    appEngine: (appId: string) => Promise<string | null>;
    serverEngine: () => string;
}

const realDeps: SaveGateDeps = {
    availability: (orgId) => warehouseAvailability(orgId),
    appEngine: async (appId) => ((await (nodeRequire('../../core/dataEngine/studioPgMigrationIo.mts') as { readEngineState: (id: string) => Promise<{ engine?: string } | null> }).readEngineState(appId))?.engine ?? null),
    serverEngine: () => (nodeRequire('../../utils/engineFlag') as { getDialect(): string }).getDialect(),
};

const tablesOf = (m: unknown): Obj[] => (m && typeof m === 'object' && Array.isArray((m as Obj).tables) ? ((m as Obj).tables as unknown[]).filter((t): t is Obj => !!t && typeof t === 'object') : []);

/** A table whose layer changed between the two models, or null. */
function layerChange(previous: unknown, next: unknown): Obj | null {
    const before = new Map(tablesOf(previous).map((t) => [t.id, t]));
    for (const t of tablesOf(next)) {
        const was = before.get(t.id);
        if (was && (was.layer ?? null) !== (t.layer ?? null)) return t;
    }
    return null;
}

/** The subject fields of a table as one text ('' for none), to compare two models. */
const subjectsOf = (t: Obj | undefined): string => (t && Array.isArray(t.subjectFields) && t.subjectFields.length ? String(stableStringify(t.subjectFields)) : '');

/**
 * True when the next model adds a raw table, adds or changes a load block, or adds or changes the
 * subject fields of a table (a warehouse word: it raises the data model version, which an
 * installation without the warehouse cannot read). Removing subject fields is not new work.
 */
export function addsWarehouseWork(previous: unknown, next: unknown): boolean {
    const rawBefore = new Set(tablesOf(previous).filter(isRawTable).map((t) => t.id));
    if (tablesOf(next).some((t) => isRawTable(t) && !rawBefore.has(t.id))) return true;
    const before = new Map(tablesOf(previous).map((t) => [t.id, t]));
    if (tablesOf(next).some((t) => isModelTable(t) && !same(t.recipe, before.get(t.id)?.recipe))) return true;
    if (tablesOf(next).some((t) => subjectsOf(t) !== '' && subjectsOf(t) !== subjectsOf(before.get(t.id)))) return true;
    const loadsBefore = new Map(loadSources(previous).map((c) => [c.id, c.load]));
    return loadSources(next).some((c) => !loadsBefore.has(c.id) || !same(loadsBefore.get(c.id), c.load));
}

/**
 * After a save that passed: the schedules of the sources go onto their rows in the same
 * transaction (sourceState.mts, the schedule's clock), and a source whose address or saved
 * connection changed loses its confirmation. Nothing for a model without sources.
 */
export async function warehouseAfterSave({ appId, previous, next, client }: { appId: string; previous: unknown; next: unknown; client: Client }): Promise<void> {
    if (!loadSources(previous).length && !loadSources(next).length) return;
    const run = (sql: string, params?: unknown[]) => client.query(sql, params);
    await syncSchedulesIn(run, appId, next);
    // A source that now reads elsewhere, or with another saved connection, waits for its owner again.
    await resetConfirmationsIn(run, appId, changedConnections(previous, next));
}

export async function warehouseSaveRefusal(
    { appId, previous, next, client, modelAccess = null }: { appId: string; previous: unknown; next: unknown; client: Client; modelAccess?: string | null },
    deps: SaveGateDeps = realDeps,
): Promise<SaveRefusal | null> {
    const access = modelAccessRefusal(previous, next, modelAccess);
    if (access) return access;
    const moved = layerChange(previous, next);
    if (moved) {
        return {
            status: 409, code: 'layer_change',
            message: `The table "${String(moved.key)}" cannot change its layer: its rows were written another way. Make a new table in that layer instead.`,
        };
    }
    if (!addsWarehouseWork(previous, next)) return null;
    const { rows } = await client.query('SELECT organization_id FROM studio_apps WHERE id = $1', [appId]);
    const orgId = typeof rows[0]?.organization_id === 'string' ? rows[0].organization_id as string : null;
    const avail = await deps.availability(orgId);
    if (!avail.ok) return { status: 409, code: avail.code, message: avail.message };
    const engine = pgEngineRefusal(await deps.appEngine(appId), deps.serverEngine());
    return engine ? { status: engine.status, code: engine.code, message: engine.message, details: engine.details } : null;
}
