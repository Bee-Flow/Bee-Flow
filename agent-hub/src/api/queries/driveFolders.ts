// Connected drive folders (OneDrive, Nextcloud): a person's connected folders, the folder pickers, the live listing of
// a folder and opening one of its files, and the organisation's policy for them. The one place that knows the wire
// contract of /api/drive-connections and /api/org/drive-policy (server/routes/driveConnections.mts and
// orgDrivePolicy.mts). Responses are typed here; the generated types describe the requests.

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefusedError } from '../mutate';
import { apiFetch, apiJson, apiRequest } from '../typedRequest';
import { gridAnswerOf, gridWindowQuery, nextPreviewWait, type GridSource, type PreviewAnswer } from './filePreviews';
import { useAdminOrgScope } from '../adminOrgScope';

export type DriveProvider = 'nextcloud' | 'onedrive';
export type DriveAccess = 'read' | 'read_write';
type ConnectionStatus = 'ok' | 'provider_off' | 'own_not_allowed' | 'location_removed' | 'not_in_audience';

export const DRIVE_PROVIDERS: readonly DriveProvider[] = ['onedrive', 'nextcloud'];

export interface DriveConnection {
    id: string;
    provider: DriveProvider;
    kind: 'own' | 'location';
    locationId: string | null;
    providerId: string | null;
    /** null while the row is locked (zero knowledge without the session key). */
    label: string | null;
    locked: boolean;
    access: DriveAccess;
    maxAccess: DriveAccess;
    status: ConnectionStatus;
    createdAt: string | null;
    updatedAt: string | null;
}

export interface VisibleLocation { id: string; label: string; access: DriveAccess }

interface ProviderOffer { enabled: boolean; allowOwnFolders: boolean; ownAccess: DriveAccess; locations: VisibleLocation[] }

export interface DriveOverview { providers: Record<DriveProvider, ProviderOffer>; connections: DriveConnection[] }

/** A folder in a picker: what it is called, how to go into it, and whether it may be connected (and if not, why). */
export interface PickerFolder {
    name: string;
    connectable: boolean;
    /** End-to-end encrypted in Nextcloud: listed, never connectable. */
    encrypted?: true;
    /** (the administrator's picker) a Nextcloud group folder or external storage. */
    shared?: true;
    /** An own folder that lies inside a shared location the person sees. */
    locationId?: string;
    ref: string;
    driveId?: string;
    providerId: string | null;
}

/** One level of a picker; `nextPage` asks for the rest of a long level. */
export interface PickerListing {
    folders: PickerFolder[];
    nextPage: string | null;
    folder: { ref: string; driveId?: string };
    location: { id: string; label: string } | null;
    provider: DriveProvider;
}

/** One row of a live folder: a file or a folder, as the drive reports it now. */
export interface DriveItem {
    name: string;
    type: 'folder' | 'file';
    /** What to send back as `parent` (a folder) or `item` (a file). */
    ref: string;
    format: string | null;
    size: number | null;
    modifiedAt: string | null;
    /** The drive's change marker: a new value is a new version of the file. */
    marker: string | null;
    /** The viewer shows it (a known format within the size cap). */
    canOpen: boolean;
    /** The drive's own page of it. */
    webUrl: string | null;
    providerId: string | null;
    encrypted?: true;
    restricted?: true;
}

export interface DriveListing { folder: { ref: string; name: string }; items: DriveItem[]; nextPage: string | null }

export interface LocationAudience { mode: 'everyone' | 'groups'; groupIds: string[] }

export interface AdminLocation {
    id: string;
    label: string;
    access: DriveAccess;
    audience: LocationAudience;
    path?: string;
    driveId?: string;
    itemId?: string;
    connectedPeople: number;
}

export interface AdminProvider { enabled: boolean; allowOwnFolders: boolean; ownAccess: DriveAccess; locations: AdminLocation[] }

export interface DrivePolicyView {
    providers: Record<DriveProvider, AdminProvider>;
    sharepointAvailable: boolean;
    updatedAt: string | null;
    updatedBy: string | null;
    removedConnections?: number;
}

/** A location as it is saved: a known id is kept, no id makes a new one. */
export interface LocationInput {
    id?: string;
    label: string;
    access: DriveAccess;
    audience: LocationAudience;
    path?: string;
    driveId?: string;
    itemId?: string;
}

export interface ProviderPolicyInput {
    provider: DriveProvider;
    enabled: boolean;
    allowOwnFolders: boolean;
    ownAccess: DriveAccess;
    locations: LocationInput[];
}

export interface OrgGroup { id: string; name?: string }

// ─── Errors ─────────────────────────────────────────────────────────────

/** What a refusal from the drive routes says: its code, the wait a throttled drive asked for, the sign-in reason. */
export interface DriveProblem {
    code: string | null;
    status: number | null;
    retryAfterSeconds: number | null;
    reason: string | null;
    message: string;
}

export function driveProblemOf(err: unknown): DriveProblem {
    const refused = err instanceof RefusedError ? err : null;
    const body = (refused?.body ?? null) as { code?: unknown; details?: { retryAfterSeconds?: unknown; reason?: unknown } } | null;
    const wait = body?.details?.retryAfterSeconds;
    return {
        code: typeof body?.code === 'string' ? body.code : null,
        status: refused ? refused.status : null,
        retryAfterSeconds: typeof wait === 'number' && wait > 0 ? wait : null,
        reason: typeof body?.details?.reason === 'string' ? body.details.reason : null,
        message: err instanceof Error ? err.message : String(err),
    };
}

// ─── A person's folders ─────────────────────────────────────────────────

const OVERVIEW_KEY = ['drive-folders', 'overview'] as const;

/** The person's connections and what the organisation offers; null when the server has the feature switched off. */
export function useDriveOverview(enabled = true) {
    return useQuery<DriveOverview | null, Error>({
        queryKey: OVERVIEW_KEY,
        queryFn: async () => {
            try {
                return await apiJson<'GET /api/drive-connections', DriveOverview>('GET /api/drive-connections');
            } catch (err) {
                if (err instanceof RefusedError && (err.status === 404 || driveProblemOf(err).code === 'drive_no_organisation')) return null;
                throw err;
            }
        },
        enabled,
        staleTime: 30_000,
        retry: false,
    });
}

export interface BrowseParams {
    provider: DriveProvider;
    location?: string;
    parent?: string;
    drive?: string;
    view?: 'mine' | 'shared';
}

/** Who the picker lists for: the person (inside the policy) or the administrator choosing a shared location. */
export type PickerSource = 'person' | 'admin';

/** One level of a folder picker, page by page. */
export function useDriveBrowse(source: PickerSource, params: BrowseParams, enabled = true) {
    const orgId = useAdminOrgScope();
    return useInfiniteQuery<PickerListing, Error>({
        queryKey: ['drive-folders', 'browse', source, orgId, params],
        queryFn: ({ pageParam }) => {
            const page = typeof pageParam === 'string' ? pageParam : undefined;
            if (source === 'admin') {
                const { location: _location, ...rest } = params;
                return apiJson<'GET /api/org/drive-policy/browse', PickerListing>('GET /api/org/drive-policy/browse', { query: { ...rest, page, orgId: orgId ?? undefined } });
            }
            return apiJson<'GET /api/drive-connections/browse', PickerListing>('GET /api/drive-connections/browse', { query: { ...params, page } });
        },
        initialPageParam: undefined,
        getNextPageParam: (last) => last.nextPage ?? undefined,
        enabled,
        retry: false,
    });
}

const REAUTH_KEY = ['drive-folders', 'reauth'] as const;

/** The connections whose listing said the person must sign in to the drive again (this session only). */
export function useReauthNeeded(): Readonly<Record<string, true>> {
    return useQuery<Record<string, true>>({ queryKey: REAUTH_KEY, queryFn: () => ({}), staleTime: Infinity, gcTime: Infinity }).data ?? {};
}

/** Remember (or forget) that a connection needs the person to sign in again. */
function useNoteReauth(): (connectionId: string, needed: boolean) => void {
    const qc = useQueryClient();
    return (connectionId, needed) => qc.setQueryData<Record<string, true>>(REAUTH_KEY, (prev = {}) => {
        if (!!prev[connectionId] === needed) return prev;
        const next = { ...prev };
        if (needed) next[connectionId] = true;
        else delete next[connectionId];
        return next;
    });
}

/**
 * One level of a connected folder, live from the drive, page by page. A listing that says the person must sign in to
 * the drive again is remembered for the connection's row in the overview; a listing that works clears it.
 */
export function useDriveItems(connectionId: string, parent: string | undefined) {
    const noteReauth = useNoteReauth();
    return useInfiniteQuery<DriveListing, Error>({
        queryKey: ['drive-folders', 'items', connectionId, parent ?? null],
        queryFn: async ({ pageParam }) => {
            try {
                const listing = await apiJson<'GET /api/drive-connections/{id}/items', DriveListing>('GET /api/drive-connections/{id}/items', {
                    params: { id: connectionId },
                    query: { parent, page: typeof pageParam === 'string' ? pageParam : undefined },
                });
                noteReauth(connectionId, false);
                return listing;
            } catch (err) {
                const p = driveProblemOf(err);
                if (p.code === 'drive_not_connected' && p.reason === 'needs_reauth') noteReauth(connectionId, true);
                throw err;
            }
        },
        initialPageParam: undefined,
        getNextPageParam: (last) => last.nextPage ?? undefined,
        retry: false,
    });
}

/** The bytes of one file of a connected folder (read-only), for the viewer. */
export function useDriveFile(connectionId: string, item: DriveItem, enabled: boolean) {
    return useQuery<Blob, Error>({
        queryKey: ['drive-folders', 'file', connectionId, item.ref, item.marker],
        queryFn: async () => (await apiRequest('GET /api/drive-connections/{id}/file', { params: { id: connectionId }, query: { item: item.ref } })).blob(),
        enabled,
        staleTime: 60_000,
        gcTime: 60_000,
        retry: false,
    });
}

/**
 * The document converter's PDF of a Word, PowerPoint or .xls file of a connected folder, asked again while the server
 * says it is on its way (as the chat's file panel asks); `unavailable` when this server has no converter for it.
 */
export function useDriveOfficePreview(connectionId: string, item: DriveItem, enabled: boolean) {
    return useQuery<PreviewAnswer, Error>({
        queryKey: ['drive-folders', 'preview', connectionId, item.ref, item.marker],
        queryFn: async () => {
            const res = await apiFetch('GET /api/drive-connections/{id}/preview', { params: { id: connectionId }, query: { item: item.ref, part: 'pdf' } });
            if (res.status === 202) {
                const body = await res.json().catch(() => null) as { retryAfterMs?: unknown } | null;
                const wait = typeof body?.retryAfterMs === 'number' && body.retryAfterMs > 0 ? body.retryAfterMs : 3000;
                return { kind: 'waiting', retryAfterMs: wait };
            }
            if (res.status === 503 || res.status === 415) return { kind: 'unavailable' };
            if (!res.ok) {
                const body = await res.json().catch(() => null) as { error?: unknown } | null;
                throw new RefusedError(typeof body?.error === 'string' ? body.error : `HTTP ${res.status}`, { status: res.status, body });
            }
            return { kind: 'ready', blob: await res.blob() };
        },
        enabled,
        staleTime: 60_000,
        gcTime: 60_000,
        retry: false,
        refetchInterval: (query) => (query.state.data?.kind === 'waiting' ? nextPreviewWait(query.state.dataUpdateCount, query.state.data.retryAfterMs) : false),
    });
}

/** The grid windows of a workbook of a connected folder, for the chat's grid (SheetPanel). */
export function driveGridSource(connectionId: string, item: DriveItem): GridSource {
    return {
        id: `drive:${connectionId}:${item.ref}:${item.marker ?? ''}`,
        fetchWindow: async (sheet, window) => gridAnswerOf(await apiFetch('GET /api/drive-connections/{id}/preview', {
            params: { id: connectionId }, query: { item: item.ref, part: 'grid', ...gridWindowQuery(sheet, window) },
        })),
    };
}

/** Hand the person a file of a connected folder as a download. */
export async function downloadDriveFile(connectionId: string, item: DriveItem): Promise<void> {
    const res = await apiRequest('GET /api/drive-connections/{id}/file', { params: { id: connectionId }, query: { item: item.ref, download: '1' } });
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = item.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export interface ConnectInput {
    provider: DriveProvider;
    locationId?: string;
    path?: string;
    driveId?: string;
    itemId?: string;
    label?: string;
}

export function useConnectFolder() {
    const qc = useQueryClient();
    return useMutation<{ connection: DriveConnection; alreadyConnected: boolean }, Error, ConnectInput>({
        mutationFn: (body) => apiJson('POST /api/drive-connections', { body }),
        onSuccess: () => qc.invalidateQueries({ queryKey: OVERVIEW_KEY }),
    });
}

export function useRenameConnection() {
    const qc = useQueryClient();
    return useMutation<{ connection: DriveConnection }, Error, { id: string; label: string }>({
        mutationFn: ({ id, label }) => apiJson('PATCH /api/drive-connections/{id}', { params: { id }, body: { label } }),
        onSuccess: () => qc.invalidateQueries({ queryKey: OVERVIEW_KEY }),
    });
}

export function useDisconnectFolder() {
    const qc = useQueryClient();
    return useMutation<{ removed: boolean }, Error, string>({
        mutationFn: (id) => apiJson('DELETE /api/drive-connections/{id}', { params: { id } }),
        onSuccess: () => qc.invalidateQueries({ queryKey: OVERVIEW_KEY }),
    });
}

// ─── The organisation's policy ──────────────────────────────────────────

const policyKey = (orgId: string | null) => ['drive-folders', 'policy', orgId] as const;

export function useDrivePolicy() {
    const orgId = useAdminOrgScope();
    return useQuery<DrivePolicyView, Error>({
        queryKey: policyKey(orgId),
        queryFn: () => apiJson<'GET /api/org/drive-policy', DrivePolicyView>('GET /api/org/drive-policy', { query: { orgId: orgId ?? undefined } }),
        retry: false,
    });
}

/** Replace one provider's policy; the answer is the new view. */
export function useSaveDrivePolicy() {
    const orgId = useAdminOrgScope();
    const qc = useQueryClient();
    return useMutation<DrivePolicyView, Error, ProviderPolicyInput>({
        mutationFn: (body) => apiJson('PUT /api/org/drive-policy', { query: { orgId: orgId ?? undefined }, body }),
        onSuccess: (view) => qc.setQueryData(policyKey(orgId), view),
    });
}

/** The kill switch: the provider off and every connection of it removed. */
export function useDisconnectAllDrives() {
    const orgId = useAdminOrgScope();
    const qc = useQueryClient();
    return useMutation<DrivePolicyView, Error, DriveProvider>({
        mutationFn: (provider) => apiJson('POST /api/org/drive-policy/disconnect-all', { query: { orgId: orgId ?? undefined }, body: { provider } }),
        onSuccess: (view) => qc.setQueryData(policyKey(orgId), view),
    });
}

/** The organisation's groups, for a shared location's audience. */
export function useOrgGroups(enabled = true) {
    const orgId = useAdminOrgScope();
    return useQuery<OrgGroup[], Error>({
        queryKey: ['drive-folders', 'groups', orgId],
        queryFn: async () => {
            const rows = await apiJson<'GET /auth/groups', unknown>('GET /auth/groups', { query: { scope: 'admin', orgId: orgId ?? undefined } });
            return Array.isArray(rows) ? (rows as OrgGroup[]) : [];
        },
        enabled,
        staleTime: 60_000,
        retry: false,
    });
}

/** The policy of one provider as the PUT takes it, from the view. */
export function policyInputOf(provider: DriveProvider, view: AdminProvider): ProviderPolicyInput {
    return {
        provider,
        enabled: view.enabled,
        allowOwnFolders: view.allowOwnFolders,
        ownAccess: view.ownAccess,
        locations: view.locations.map(({ connectedPeople: _n, ...l }) => l),
    };
}
