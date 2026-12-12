/**
 * What the warehouse's builder tools (sourceTools.mts, sourceReadTools.mts) and the wizard's routes
 * reach outside this folder, in one object a test can change member by member (an ES module's
 * exports cannot be reassigned, the members of this object can).
 *
 * Every tool asks `gateOf` first: with the warehouse switch off, or in a zero-knowledge
 * organisation before its administrator accepted the declaration, each one refuses with the
 * sentence the Sources tab shows, and nothing is read or written.
 */

import { createRequire } from 'node:module';

import type { DataRun } from '../../stores/studioAppData/dataJobQueue.mts';
import { realPayloadDeps, type PayloadDeps } from './aiDataPayload.mts';
import { auditWarehouse } from './audit.mts';
import type { Scan } from './inspectSource.mts';
import type { SourceReader } from './loadRun.mts';
import { warehouseAvailability, type Availability } from './warehouseSwitch.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type ToolApp = { id: string; userId: string; organizationId?: string | null };
export type Draft = Obj & { appId?: string | null; userId: string; orgId?: string | null; dataModel?: unknown; dataModelVersion?: unknown; rowCounts?: unknown };
export type Persisted = Obj & { error?: string };

export interface ToolDeps {
    availability(orgId: string | null): Promise<Availability>;
    /** The owner's saved connections: provider ids and their state, never a token. */
    connections(userId: string): Promise<Array<{ provider: string; status: string }>>;
    /** The owner's saved database connections (databaseConnections.mts): ids, engines and names, never a secret. */
    databaseConnections(userId: string): Promise<Array<{ id: string; engine: 'postgres' | 'firebird' }>>;
    /** The provider an integration signs in with, or null. */
    providerOf(integrationId: string): string | null;
    /** Whether an attachment of the app exists (a file source's file). */
    hasFile(app: ToolApp, attachmentId: string): Promise<boolean>;
    reader(connector: Obj, app: ToolApp, load: Obj): SourceReader;
    /** A guard request over one column's text (all categories), or null without a guard. */
    scan: Scan;
    /** Save the data model; `saveOpts` go to the store as they are (a person's `goLive` answers: the reason a live name goes). */
    persist(draft: Draft, next: Obj, rebase: (server: Obj) => Obj, saveOpts?: Obj): Promise<Persisted>;
    listRuns(appId: string, o: { sourceId?: string | null; limit?: number }): Promise<DataRun[]>;
    cancelQueued(appId: string, sourceId: string): Promise<number>;
    runNow(app: ToolApp, sourceId: string, userId: string): Promise<{ jobId: string; existing: boolean }>;
    /** The derive jobs of the app's tables and the tables marked behind (mcpTableJobs.mts). */
    tableJobs(app: ToolApp, o: { tableId: string | null }): Promise<Obj>;
    /** Who confirmed a source in the Sources tab (sourceState.mts), or null when nobody has. */
    confirmedOwner(appId: string, sourceId: string): Promise<string | null>;
    payload: PayloadDeps;
    audit: typeof auditWarehouse;
}

const realTableJobs: ToolDeps['tableJobs'] = async (app, o) => {
    const { tableJobsOf } = nodeRequire('../mcpTableJobs.mts') as typeof import('../mcpTableJobs.mts');
    return tableJobsOf(app, { tableId: o.tableId, kind: null, perTable: 3 });
};

export const toolDeps: ToolDeps = {
    availability: (orgId) => warehouseAvailability(orgId),
    connections: async (userId) => {
        const list = await (nodeRequire('../../stores/automationCredentialStore') as { listProvidersForUser: (u: string) => Promise<Array<{ provider: string; status: string }>> }).listProvidersForUser(userId);
        return list.map((c) => ({ provider: String(c.provider), status: String(c.status) }));
    },
    databaseConnections: async (userId) => (await (nodeRequire('./databaseConnections.mts') as typeof import('./databaseConnections.mts')).listDatabaseConnections(userId)).map((c) => ({ id: c.id, engine: c.engine })),
    providerOf: (integrationId) => {
        try {
            const { providersForIntegrations } = nodeRequire('../../auth/integrationProviders.mts') as { providersForIntegrations: (ids: string[]) => string[] };
            return providersForIntegrations([integrationId])[0] || null;
        } catch {
            return null;
        }
    },
    hasFile: async (app, attachmentId) => {
        const store = nodeRequire('../../stores/studioAppDataStore') as { getAttachment: (id: string, a: string, o: string) => Promise<{ quarantined?: boolean } | null> };
        const row = await store.getAttachment(attachmentId, app.id, app.userId).catch(() => null);
        return !!row && !row.quarantined;
    },
    reader: (connector, app, load) => (nodeRequire('./sourceReaders.mts') as typeof import('./sourceReaders.mts')).sourceReader(connector, app, load),
    scan: async (text) => {
        const pii = nodeRequire('../../core/privacy/piiDetection') as { detectPii: (t: string) => Promise<{ degraded?: boolean; entities?: unknown } | null> };
        return pii.detectPii(text);
    },
    persist: async (draft, next, rebase, saveOpts) => {
        const shared = nodeRequire('../builderTools/dataToolsShared') as {
            persistDataModel: (d: Draft, n: Obj, o: { rebase: (m: Obj) => Obj; saveOpts?: Obj }) => Promise<Persisted>;
            dataModelPersistError: (p: Persisted) => Persisted | null;
        };
        const persisted = await shared.persistDataModel(draft, next, { rebase, ...(saveOpts ? { saveOpts } : {}) });
        return shared.dataModelPersistError(persisted) ?? persisted;
    },
    listRuns: (appId, o) => (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue().listRuns(appId, { ...o, kind: null }),
    cancelQueued: (appId, sourceId) => (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue().cancelQueued(appId, sourceId),
    runNow: (app, sourceId, userId) => (nodeRequire('./warehouseService.mts') as typeof import('./warehouseService.mts')).runSourceNow(app, sourceId, userId),
    tableJobs: realTableJobs,
    confirmedOwner: async (appId, sourceId) => {
        const { sourceStates } = nodeRequire('./sourceState.mts') as typeof import('./sourceState.mts');
        return (await sourceStates().statesOf(appId)).get(sourceId)?.confirmedOwner ?? null;
    },
    payload: realPayloadDeps(),
    audit: auditWarehouse,
};

/** The app of a draft, as the warehouse names it. */
export function appOf(draft: Draft): ToolApp {
    return { id: String(draft.appId), userId: draft.userId, organizationId: draft.orgId ?? null };
}

/** Null when the warehouse tools may run for this draft, else the refusal the model reads. */
export async function gateOf(draft: Draft, deps: ToolDeps = toolDeps): Promise<Obj | null> {
    if (!draft.appId) return { error: 'The app is not saved yet: add a table first, then a source.' };
    const avail = await deps.availability(draft.orgId ?? null);
    if (avail.ok) return null;
    return { error: avail.message, code: avail.code, _fixHint: 'Tell the user: loading data at scale is not available for this organisation now. Nothing was read or written.' };
}
