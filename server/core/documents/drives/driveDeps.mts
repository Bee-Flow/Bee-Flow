/**
 * The collaborators of the live folder view (core/documents/drives/), behind one interface so the tests hand in fakes
 * for the store, the policy, the person's groups and above all the drives themselves; the default instance uses the
 * real ones, required lazily.
 *
 * `resolveApi` is the spreadsheet mirror's linker gate (spreadsheetFile/linkerAuth.js resolveLinker) with the VIEWER
 * as the linking account: the integration must be on for them, their own Microsoft credential comes from the vault
 * (Settings → Connections), their Nextcloud connection is the connector acting as them (or their own OAuth or app
 * password), the Nextcloud instance must be the one the folder was connected from, and their per-folder Nextcloud
 * scope must cover the folder. Nothing here ever uses app-wide access or another person's credential.
 */

import { createRequire } from 'node:module';
import type { DrivePreviewIndex } from './drivePreviewIndex.mts';
import { randomUUID } from 'node:crypto';
import type { DriveConnectionStore } from '../../../stores/driveConnections.mts';
import type { DrivePolicy, DriveProvider, PolicyDeps } from './drivePolicy.mts';

const nodeRequire = createRequire(import.meta.url);

/** A file or folder as the provider layer (spreadsheetFile/providers) describes it, in its `all` mode. */
export interface FileRef {
    provider?: string;
    fileId?: string | null;
    driveId?: string | null;
    path?: string | null;
    name?: string | null;
    mimeType?: string | null;
    format?: string | null;
    size?: number | null;
    modifiedAt?: string | null;
    etag?: string | null;
    webUrl?: string | null;
    parentId?: string | null;
    isFolder?: boolean;
    marker?: Record<string, unknown>;
    encrypted?: boolean;
    mountType?: string;
}

export type ParentRef = string | { id: string; driveId: string } | null;

/** The verbs of a provider FileApi this feature uses. */
export interface FileApi {
    list(opts: { view?: string; path?: string; parentId?: ParentRef; pageToken?: string | null; pageSize?: number | null }): Promise<{ items?: FileRef[]; nextPageToken?: string | null }>;
    probe(file: FileRef): Promise<{ file: FileRef; size?: number | null; name?: string | null; marker?: unknown }>;
    download(file: FileRef, opts?: { maxBytes?: number | null }): Promise<{ buffer: Buffer }>;
    /** Write new bytes over a file, guarded by its marker (Nextcloud `etag`, OneDrive `eTag`): a changed file is a conflict. */
    upload?(file: FileRef, buffer: Buffer, opts: { ifMatch: Record<string, unknown> | null }): Promise<{ marker?: Record<string, unknown> | null }>;
    statFolder?(path: string): Promise<FileRef | null>;
    ownDriveId?(): Promise<string | null>;
    root?: string;
}

export interface ResolvedApi {
    api: FileApi;
    cred: { fetch?: (url: string, init?: RequestInit) => Promise<Response> } | null;
}

/** The provider layer's name for a drive provider. */
export const LAYER_PROVIDER: Readonly<Record<DriveProvider, string>> = Object.freeze({ nextcloud: 'nextcloud_files', onedrive: 'onedrive' });
export const PROVIDER_NAME: Readonly<Record<DriveProvider, string>> = Object.freeze({ nextcloud: 'Nextcloud', onedrive: 'OneDrive' });

export interface LinkerSource {
    provider: string;
    file: { path?: string; id?: string };
    linkedByUserId: string;
    ncInstanceId?: string;
}

export interface DriveDeps {
    store: DriveConnectionStore;
    getPolicy: (orgId: string) => Promise<DrivePolicy>;
    policyDeps: () => PolicyDeps;
    /** The ids of this person's groups that belong to the organisation. */
    groupsOf: (userId: string, orgId: string) => Promise<Set<string>>;
    /** The ids of every group of the organisation. */
    orgGroupIds: (orgId: string) => Promise<Set<string>>;
    /** The Nextcloud instance the organisation is bound to, or null. */
    orgNcInstance: (orgId: string) => Promise<string | null>;
    resolveApi: (source: LinkerSource, opts: { orgId: string; accept: string; fresh?: boolean }) => Promise<ResolvedApi>;
    joinDavPath: (root: string, path: string) => string;
    audit: (action: string, targetId: string, actorId: string, values: Record<string, unknown>, orgId: string) => Promise<unknown>;
    newId: () => string;
    /** The notes of the converter's pictures of drive files, to delete them with the folder (drivePreviewIndex.mts). */
    previews: DrivePreviewIndex;
}

function groupIdsOf(user: { groups?: unknown } | null | undefined): string[] {
    const raw = user?.groups;
    if (Array.isArray(raw)) return raw.map(String);
    try { const parsed = JSON.parse(String(raw || '[]')) as unknown; return Array.isArray(parsed) ? parsed.map(String) : []; } catch { return []; }
}

type UserStoreLike = {
    getUser: (id: string) => Promise<{ groups?: unknown } | null>;
    getAllGroups: () => Promise<Array<{ id: string; organizationId?: string | null }>>;
    getOrganization: (id: string) => Promise<{ nc_instance_id?: string | null; ncInstanceId?: string | null } | null>;
    logAccessAudit: (action: string, targetType: string, targetId: string, changedBy: string, oldValues: unknown, newValues: unknown, orgId: string) => Promise<unknown>;
};

/** The real collaborators. */
export function realDriveDeps(): DriveDeps {
    const userStore = (): UserStoreLike => nodeRequire('../../../stores/userStore.js') as UserStoreLike;
    const orgGroupIds = async (orgId: string): Promise<Set<string>> => new Set(((await userStore().getAllGroups()) || []).filter((g) => g && g.organizationId === orgId).map((g) => g.id));
    return {
        store: (nodeRequire('../../../stores/driveConnections.mts') as { driveConnectionStore: () => DriveConnectionStore }).driveConnectionStore(),
        getPolicy: (orgId) => (nodeRequire('./drivePolicy.mts') as typeof import('./drivePolicy.mts')).getDrivePolicy(orgId),
        policyDeps: () => ({
            configStore: nodeRequire('../../../stores/configStore.js') as PolicyDeps['configStore'],
            logAccessAudit: (...a) => userStore().logAccessAudit(...a),
        }),
        groupsOf: async (userId, orgId) => {
            const [user, inOrg] = await Promise.all([userStore().getUser(userId), orgGroupIds(orgId)]);
            return new Set(groupIdsOf(user).filter((g) => inOrg.has(g)));
        },
        orgGroupIds,
        orgNcInstance: async (orgId) => {
            const org = await userStore().getOrganization(orgId);
            return (org && (org.nc_instance_id || org.ncInstanceId)) || null;
        },
        resolveApi: (source, opts) => (nodeRequire('../../dataEngine/sources/spreadsheetFile/linkerAuth.js') as {
            resolveLinker: (s: LinkerSource, o: { orgId: string; accept: string; fresh?: boolean }) => Promise<ResolvedApi>;
        }).resolveLinker(source, opts),
        joinDavPath: (root, path) => (nodeRequire('../../integrations/integrationClients.js') as {
            integrationClient: (name: string) => { joinDavPath: (r: string, p: string) => string };
        }).integrationClient('nextcloudWebdav').joinDavPath(root, path),
        audit: (action, targetId, actorId, values, orgId) => userStore().logAccessAudit(action, 'drive_connection', targetId, actorId, null, values, orgId),
        newId: () => `dc_${randomUUID()}`,
        previews: (nodeRequire('./drivePreviewIndex.mts') as typeof import('./drivePreviewIndex.mts')).realDrivePreviewIndex(),
    };
}

let cached: DriveDeps | null = null;
/** The real collaborators, built once. */
export function defaultDriveDeps(): DriveDeps {
    if (!cached) cached = realDriveDeps();
    return cached;
}
