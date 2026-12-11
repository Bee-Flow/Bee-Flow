/**
 * The data model changes a publication takes live, with who made them:
 *
 *   partAuthors                  per data model object (its part key, appStudio/dataModelParts.mts),
 *                                the people whose saves since the publication changed it, read from the
 *                                saved versions (stores/studioAppData/dataModelVersions.mts) one after
 *                                the other: not only who saved it last
 *   authorsSincePublication      the same for an app, from its live publication snapshot
 *   auditModelChangesOnPublish   wraps the answer of the check before publication: once the publication
 *                                is done, one audit line per line of the data model section of "What
 *                                changes" (appStudio/dataModelImpact.mts), with who made it
 *
 * The changes are read before the publication stamps its snapshot (that makes the published model the
 * current one); a failure to read them is logged and never stops the publication.
 */

import { createRequire } from 'node:module';
import { modelPartHashes } from '../../appStudio/dataModelParts.mts';
import { dataModelSection, type ModelChange } from '../../appStudio/dataModelImpact.mts';
import { BUILD_AUDIT, recordBuildEvent } from '../../appStudio/buildAudit.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
export type PublishedApp = { id: string; userId: string; name?: string | null; organizationId?: string | null; publishedDefinition?: unknown };
export type Authors = Record<string, string[]>;
export type AuthoredChange = ModelChange & { by: string[] };

export interface PublishedChangesDeps {
    lastPublication: (appId: string) => Promise<{ dataModel: unknown; createdAt: string | null } | null>;
    currentModel: (app: PublishedApp) => Promise<unknown>;
    versionsSince: (appId: string, since: string) => Promise<Array<{ model: unknown; createdBy: string | null }>>;
    audit: (action: string, app: PublishedApp, actorId: string, details: Obj) => Promise<void>;
}

/** Per part, who changed it in `versions` (oldest first), each compared with the one before; the first with `published`. */
export function partAuthors(published: unknown, versions: Array<{ model: unknown; createdBy: string | null }>): Authors {
    const out: Authors = {};
    let before = modelPartHashes(published ?? {});
    for (const v of versions) {
        const now = modelPartHashes(v.model ?? {});
        for (const part of new Set([...before.keys(), ...now.keys()])) {
            if (before.get(part) === now.get(part) || !v.createdBy) continue;
            const list = out[part] ?? (out[part] = []);
            if (!list.includes(v.createdBy)) list.push(v.createdBy);
        }
        before = now;
    }
    return out;
}

/** Who changed each data model object since the app's live publication; empty without one. */
export async function authorsSincePublication(deps: PublishedChangesDeps, app: PublishedApp): Promise<Authors> {
    const snapshot = await deps.lastPublication(app.id);
    if (!snapshot?.dataModel || !snapshot.createdAt) return {};
    return partAuthors(snapshot.dataModel, await deps.versionsSince(app.id, snapshot.createdAt));
}

/** The data model section of a publication of `app` as it is now, each line with who made it. */
export async function publishedModelChanges(deps: PublishedChangesDeps, app: PublishedApp): Promise<AuthoredChange[]> {
    if (!app.publishedDefinition) return [];
    const snapshot = await deps.lastPublication(app.id);
    if (!snapshot?.dataModel) return [];
    const lines = dataModelSection({ publishedModel: snapshot.dataModel, model: await deps.currentModel(app) });
    if (!lines.length) return [];
    const authors = snapshot.createdAt ? partAuthors(snapshot.dataModel, await deps.versionsSince(app.id, snapshot.createdAt)) : {};
    return lines.map((l) => ({ ...l, by: authors[l.id] ?? [] }));
}

type GateOut = { ok: boolean; after?: () => Promise<void> };

/** The check's answer; one that lets the publication go on also writes an audit line per data model change after it. */
export async function auditModelChangesOnPublish<T extends GateOut>(out: T, app: PublishedApp, actorId: string, deps: PublishedChangesDeps = defaultDeps()): Promise<T> {
    if (!out.ok || typeof out.after !== 'function') return out;
    let lines: AuthoredChange[] = [];
    try {
        lines = await publishedModelChanges(deps, app);
    } catch (err) {
        (nodeRequire('../../utils/bestEffort') as { bestEffort: (where: string, e: unknown) => void }).bestEffort('usecases/studioApps/publishedModelChanges', err);
    }
    if (!lines.length) return out;
    const after = out.after;
    return {
        ...out,
        after: async () => {
            await after();
            for (const l of lines) {
                await deps.audit(BUILD_AUDIT.MODEL_CHANGE_PUBLISHED, app, actorId, { area: l.area, part: l.id, change: l.change, text: l.text, by: l.by });
            }
        },
    };
}

export function defaultDeps(): PublishedChangesDeps {
    const data = () => nodeRequire('../../stores/studioAppDataStore') as { initDB: () => Promise<void>; getDataModel: (appId: string, ownerId: string) => Promise<{ model?: unknown } | null> };
    const platform = () => nodeRequire('../../stores/studioApp/platformStores.mts') as typeof import('../../stores/studioApp/platformStores.mts');
    const reports = () => (nodeRequire('../../stores/studioApp/goLiveReports.mts') as typeof import('../../stores/studioApp/goLiveReports.mts')).goLiveReportStore();
    const versions = () => nodeRequire('../../stores/studioAppData/dataModelVersions.mts') as typeof import('../../stores/studioAppData/dataModelVersions.mts');
    return {
        lastPublication: async (appId) => {
            const snap = await reports().lastPublication(appId);
            return snap ? { dataModel: snap.dataModel, createdAt: snap.createdAt } : null;
        },
        currentModel: async (app) => (await data().getDataModel(app.id, app.userId))?.model ?? {},
        versionsSince: async (appId, since) => { await data().initDB(); return versions().modelVersionsSince(platform().appDb, appId, since); },
        audit: (action, app, actorId, details) => recordBuildEvent(action, app, actorId, details),
    };
}
