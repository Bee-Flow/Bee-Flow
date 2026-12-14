/** I/O for model tables. The warehouse always reads and writes as the app owner. */
import { createRequire } from 'node:module';
import type { DataJobQueue } from '../../stores/studioAppData/dataJobQueue.mts';
import { auditWarehouse } from './audit.mts';
import { warehouseAvailability, type Availability } from './warehouseSwitch.mts';
import type { ModelSnapshot, SaveResult } from './modelSave.mts';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;

export type ModelApp = { id: string; userId: string; organizationId?: string | null; definition?: unknown };

export interface ModelDeps {
    getModel(app: ModelApp): Promise<Obj | null>;
    getSnapshot?(app: ModelApp): Promise<ModelSnapshot>;
    saveModel(app: ModelApp, model: Obj, expectedVersion?: number): Promise<SaveResult>;
    availability(orgId: string | null): Promise<Availability>;
    appEngine(appId: string): Promise<string | null>;
    serverEngine(): string;
    queue: Pick<DataJobQueue, 'enqueue' | 'listRuns'>;
    rowCounts(app: ModelApp): Promise<Record<string, number>>;
    /** A read-only statement in the app's schema (the preview kind of transaction). */
    read(app: ModelApp, sql: string, params: unknown[]): Promise<Obj[]>;
    /** Drop the rows a check held back (refreshRun.mts rejectHeld). */
    dropHeld(app: ModelApp, tableId: string): Promise<boolean>;
    audit: typeof auditWarehouse;
    /** Whether the assistant in the query editor is on for the organisation (queryAiSwitch.mts); the real switch without it. */
    queryAi?(orgId: string | null): Promise<boolean>;
    /** The age of the oldest waiting event of each push source (inbox.mts waitingAges); null or absent: not known. */
    waitingAges?(app: ModelApp, sourceIds: readonly string[]): Promise<Map<string, number> | null>;
}

export function realModelDeps(): ModelDeps {
    const dataStore = () => nodeRequire('../../stores/studioAppDataStore') as {
        getDataModel: (a: string, o: string) => Promise<{ model?: Obj; modelVersion?: number } | null>;
        saveDataModel: (a: string, o: string, m: Obj, opts?: Obj) => Promise<SaveResult>;
        getRowCounts: (a: string, o: string) => Promise<Record<string, number>>;
    };
    const getSnapshot = async (app: ModelApp) => {
        const row = await dataStore().getDataModel(app.id, app.userId);
        return { model: row?.model ?? null, version: row?.modelVersion };
    };
    return {
        getSnapshot,
        getModel: async (app) => (await getSnapshot(app)).model,
        saveModel: (app, model, expectedVersion) => dataStore().saveDataModel(app.id, app.userId, model, { expectedVersion, convertTypes: true, onUnconvertible: 'refuse' }),
        availability: (orgId) => warehouseAvailability(orgId),
        appEngine: async (appId) => ((await (nodeRequire('../../core/dataEngine/studioPgMigrationIo.mts') as { readEngineState: (id: string) => Promise<{ engine?: string } | null> }).readEngineState(appId))?.engine ?? null),
        serverEngine: () => (nodeRequire('../../utils/engineFlag') as { getDialect(): string }).getDialect(),
        queue: (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue(),
        rowCounts: (app) => dataStore().getRowCounts(app.id, app.userId),
        read: async (app, sql, params) => (await (nodeRequire('../../stores/studioAppDbStore') as { query: (o: string, a: string, s: string, p: unknown[], opts: { kind: string }) => Promise<{ rows: Obj[] }> }).query(app.userId, app.id, sql, params, { kind: 'preview' })).rows,
        dropHeld: (app, tableId) => (nodeRequire('./refreshRun.mts') as typeof import('./refreshRun.mts')).rejectHeld(app, tableId),
        audit: auditWarehouse,
        waitingAges: (app, sourceIds) => (nodeRequire('./inbox.mts') as typeof import('./inbox.mts')).waitingAges(app, sourceIds),
    };
}
