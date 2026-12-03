// The organisation's policy for connected drive folders: the one place that knows the wire contract of
// /api/org/drive-policy (server/routes/orgDrivePolicy.mts) and of the organisation's groups an audience picks from.
// A person's side is ./driveFolders.ts.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson } from '../typedRequest';
import { useAdminOrgScope } from '../adminOrgScope';
import type { DriveAccess, DriveProvider } from './driveFolders';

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
