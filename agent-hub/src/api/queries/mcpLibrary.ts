// MCP library — the ONLY place that knows the /api/mcp-library wire contract.
//
// Three audiences, one server router (server/routes/mcpLibrary.js):
//   /org/*    organisation admins: their organisation's library
//   /me/*     every member: their own keys for servers that need one
//   /policy   the server administrator: what org admins may install
//
// Mutations never retry. An install or a probe opens a session to a remote
// server the admin picked; repeating one behind their back on a 5xx would
// install twice or hammer a vendor, so a failure is reported, not replayed.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiClient } from '../client';
import { useAdminOrgScope, withOrgIdParam } from '../adminOrgScope';
import type { GuideRequest, GuideReply } from '@/shared/mcp/guide.mts';

// ── Types ───────────────────────────────────────────────────────────

export type RemoteMode = 'off' | 'official' | 'allowlist' | 'any';
export type AuthStyle = 'none' | 'bearer' | 'header';
type CredentialMode = 'shared' | 'personal' | 'none';
export type AccessMode = 'everyone' | 'groups' | 'nobody';

export interface McpTool {
    hasApp?: boolean;
    title?: string;
    name: string;
    description: string;
    /** The server's own hint: true = only reads, false = may change data, null = it does not say. */
    readOnly: boolean | null;
    destructive: boolean | null;
    enabled?: boolean;
}

export interface McpAccess {
    mode: AccessMode;
    groupIds: string[];
}

interface CatalogCredential {
    key: string;
    label: string;
    help: string | null;
    helpUrl: string | null;
}

export interface CatalogEntry {
    organizationUrl?: boolean;
    signIn?: boolean;
    signInAvailable?: boolean;
    appSupport?: import('@/shared/mcp/apps.mts').AppEvidence | null;
    id: string;
    name: string;
    description: string;
    category: string;
    url: string;
    host: string | null;
    selfHosted: boolean;
    authStyle: AuthStyle;
    credential: CatalogCredential | null;
    homepage: string | null;
    docsUrl: string | null;
    repository: string | null;
    safetyNote: string | null;
    /** May this org install it under the current server policy? */
    allowed: boolean;
    installedIds: string[];
}

export interface InstalledServer {
    signIn?: boolean;
    hasAppResources?: boolean;
    id: string;
    name: string;
    description: string;
    catalogId: string | null;
    docsUrl: string | null;
    url: string | null;
    host: string | null;
    official: boolean;
    status: 'active' | 'disabled' | 'draft';
    blockedByPolicy: boolean;
    blockedReason: string | null;
    authStyle: AuthStyle;
    credential: { key: string; label: string } | null;
    credentialMode: CredentialMode;
    tools: McpTool[];
    enabledToolCount: number;
    access: McpAccess;
    installedAt: string | null;
    installedBy: string | null;
}

export interface ServerWideServer {
    id: string;
    capId: string;
    name: string;
    description: string;
    icon: string | null;
    category: string | null;
    /** 'server' = runs on this Bee Flow server; 'remote' = at the vendor. */
    runsOn: 'server' | 'remote';
    status: string;
    tools: Array<{ name: string; description: string; hasApp?: boolean }>;
    hasApps?: boolean;
    toolCount: number;
    credentials: string[];
    /** Inside the org's plan / the server admin's access menu. */
    available: boolean;
    access: McpAccess;
}

interface LibraryPolicy {
    remote: RemoteMode;
    allowsCustomUrls: boolean;
    allowedHosts: string[];
}

export interface McpLibrary {
    richVisuals?: boolean;
    policy: LibraryPolicy;
    isServerAdmin: boolean;
    catalog: CatalogEntry[];
    installed: InstalledServer[];
    serverWide: ServerWideServer[];
    groups: Array<{ id: string; name: string }>;
}

export interface ProbeInput {
    flowId?: string;
    catalogId?: string;
    url?: string;
    auth?: { style: AuthStyle; header?: string };
    credential?: string;
}

export interface ProbeResult {
    review?: string;
    hasAppResources?: boolean;
    url: string;
    tools: McpTool[];
    warnings: string[];
}

export interface InstallInput extends ProbeInput {
    review?: string;
    name?: string;
    credentialMode?: 'shared' | 'personal';
    tools?: string[];
    access: { mode: 'everyone' | 'groups'; groupIds?: string[] };
}

export interface UpdateInput {
    enabled?: boolean;
    tools?: string[];
    access?: { mode: 'everyone' | 'groups'; groupIds?: string[] };
    credentialMode?: 'personal';
}

export interface AvailableService {
    hasApps?: boolean;
    appActions?: string[];
    richVisuals?: boolean;
    docsUrl?: string | null;
    id: string;
    name: string;
    description: string;
    catalogId: string | null;
}

export interface MemberServer extends AvailableService {
    signIn?: boolean;
    signInAvailable?: boolean;
    host: string | null;
    credential: { label: string; help: string | null; helpUrl: string | null };
    sharedKey: boolean;
    connected: boolean;
}

export interface OrgMcpPolicy {
    remote: RemoteMode;
    allowedHosts: string[];
}

// ── Errors ──────────────────────────────────────────────────────────

/** A failure the server explained: its sentence, plus the code the UI can branch on. */
export class McpLibraryError extends Error {
    code: string | null;
    status: number | null;
    constructor(message: string, code: string | null, status: number | null) {
        super(message);
        this.name = 'McpLibraryError';
        this.code = code;
        this.status = status;
    }
}

function toLibraryError(e: unknown, fallback: string): McpLibraryError {
    if (e instanceof ApiError) {
        const body = (e.body || {}) as { error?: string; code?: string };
        // Some gates answer with a bare token for `error` ('feature_locked',
        // 'not_found'): that is a code, not a sentence to show anyone.
        const raw = body.error;
        const isToken = typeof raw === 'string' && /^[a-z][a-z0-9_]*$/.test(raw);
        return new McpLibraryError(isToken || !raw ? fallback : raw, body.code || (isToken ? raw as string : null), e.status ?? null);
    }
    return new McpLibraryError(fallback, null, null);
}

export async function libraryRequest<T>(fn: () => Promise<T | null>, fallback: string): Promise<T> {
    let out: T | null;
    try {
        out = await fn();
    } catch (e) {
        throw toLibraryError(e, fallback);
    }
    if (out === null || out === undefined) throw new McpLibraryError(fallback, null, null);
    return out;
}

// ── Keys ────────────────────────────────────────────────────────────

export const mcpLibraryKeys = {
    all: ['mcp-library'] as const,
    /** Keyed by the organisation a platform admin chose in the dashboard (null: the caller's own). */
    org: (orgId: string | null = null) => [...mcpLibraryKeys.all, 'org', orgId] as const,
    me: () => [...mcpLibraryKeys.all, 'me'] as const,
    policy: () => [...mcpLibraryKeys.all, 'policy'] as const,
};

const NO_RETRY = { retry: false as const };
// Remove secrets and questions as soon as the observer resets or unmounts.
// Never queue a check or install for automatic replay on reconnect.
export const sensitiveMcpRequest = { ...NO_RETRY, gcTime: 0, networkMode: 'always' as const };

export function useMcpGuide(memberServerId?: string) {
    const orgId = useAdminOrgScope();
    return useMutation<GuideReply, McpLibraryError, GuideRequest>({
        ...sensitiveMcpRequest,
        mutationFn: input => {
            const route = memberServerId
                ? `/api/mcp-library/me/${encodeURIComponent(memberServerId)}/guide`
                : withOrgIdParam('/api/mcp-library/org/guide', orgId);
            return libraryRequest(() => apiClient.post<GuideReply>(route, input, NO_RETRY), 'Setup help is unavailable.');
        },
    });
}

// ── Organisation library ────────────────────────────────────────────
// Every /org route acts on the organisation an AdminOrgScopeProvider names
// (the dashboard's choice of a platform admin), else on the caller's own.

export function useMcpLibraryQuery({ enabled = true }: { enabled?: boolean } = {}) {
    const orgId = useAdminOrgScope();
    return useQuery<McpLibrary, McpLibraryError>({
        queryKey: mcpLibraryKeys.org(orgId),
        queryFn: ({ signal }) => libraryRequest(() => apiClient.get<McpLibrary>(withOrgIdParam('/api/mcp-library/org', orgId), { signal }), 'The MCP library could not be loaded.'),
        enabled,
        // A 403 (no licence, not an admin) will not fix itself on retry.
        retry: (count, err) => !(err?.status && err.status < 500) && count < 2,
    });
}

export function useProbeMcpServer() {
    const orgId = useAdminOrgScope();
    return useMutation<ProbeResult, McpLibraryError, ProbeInput>({
        ...sensitiveMcpRequest,
        mutationFn: (input) => libraryRequest(() => apiClient.post<ProbeResult>(withOrgIdParam('/api/mcp-library/org/probe', orgId), input, NO_RETRY), 'The server could not be checked.'),
    });
}

export function useInstallMcpServer() {
    const orgId = useAdminOrgScope();
    const qc = useQueryClient();
    return useMutation<InstalledServer, McpLibraryError, InstallInput>({
        ...sensitiveMcpRequest,
        mutationFn: async (input) => {
            const res = await libraryRequest(() => apiClient.post<{ server: InstalledServer }>(withOrgIdParam('/api/mcp-library/org/servers', orgId), input, NO_RETRY), 'The server could not be installed.');
            return res.server;
        },
        onSuccess: () => qc.invalidateQueries({ queryKey: mcpLibraryKeys.all }),
    });
}

export function useUpdateMcpServer() {
    const orgId = useAdminOrgScope();
    const qc = useQueryClient();
    return useMutation<InstalledServer, McpLibraryError, { id: string; patch: UpdateInput }>({
        mutationFn: async ({ id, patch }) => {
            const res = await libraryRequest(() => apiClient.patch<{ server: InstalledServer }>(withOrgIdParam(`/api/mcp-library/org/servers/${encodeURIComponent(id)}`, orgId), patch, NO_RETRY), 'The change could not be saved.');
            return res.server;
        },
        onSuccess: () => qc.invalidateQueries({ queryKey: mcpLibraryKeys.all }),
    });
}

export function useRefreshMcpServer() {
    const orgId = useAdminOrgScope();
    const qc = useQueryClient();
    return useMutation<{ server: InstalledServer; changedTools?: string[]; newTools: string[] }, McpLibraryError, string>({
        mutationFn: (id) => libraryRequest(() => apiClient.post<{ server: InstalledServer; changedTools?: string[]; newTools: string[] }>(withOrgIdParam(`/api/mcp-library/org/servers/${encodeURIComponent(id)}/refresh`, orgId), {}, NO_RETRY), 'The tools could not be checked.'),
        onSuccess: () => qc.invalidateQueries({ queryKey: mcpLibraryKeys.all }),
    });
}

export function useSetSharedMcpKey() {
    const orgId = useAdminOrgScope();
    const qc = useQueryClient();
    return useMutation<{ ok: boolean }, McpLibraryError, { id: string; value: string }>({
        ...sensitiveMcpRequest,
        mutationFn: ({ id, value }) => libraryRequest(() => apiClient.put<{ ok: boolean }>(withOrgIdParam(`/api/mcp-library/org/servers/${encodeURIComponent(id)}/credential`, orgId), { value }, NO_RETRY), 'The key could not be saved.'),
        onSuccess: () => qc.invalidateQueries({ queryKey: mcpLibraryKeys.all }),
    });
}

export function useUninstallMcpServer() {
    const orgId = useAdminOrgScope();
    const qc = useQueryClient();
    return useMutation<{ removed: boolean }, McpLibraryError, string>({
        mutationFn: (id) => libraryRequest(() => apiClient.delete<{ removed: boolean }>(withOrgIdParam(`/api/mcp-library/org/servers/${encodeURIComponent(id)}`, orgId), NO_RETRY), 'The server could not be removed.'),
        onSuccess: () => qc.invalidateQueries({ queryKey: mcpLibraryKeys.all }),
    });
}

export function useSetServerWideAccess() {
    const orgId = useAdminOrgScope();
    const qc = useQueryClient();
    return useMutation<{ access: McpAccess }, McpLibraryError, { serverId: string; access: { mode: AccessMode; groupIds?: string[] } }>({
        mutationFn: ({ serverId, access }) => libraryRequest(() => apiClient.put<{ access: McpAccess }>(withOrgIdParam(`/api/mcp-library/org/server-wide/${encodeURIComponent(serverId)}`, orgId), { access }, NO_RETRY), 'The change could not be saved.'),
        onSuccess: () => qc.invalidateQueries({ queryKey: mcpLibraryKeys.all }),
    });
}

// ── Members' own keys ───────────────────────────────────────────────

export function useMyMcpServersQuery() {
    return useQuery<Array<MemberServer | AvailableService>, McpLibraryError>({
        queryKey: mcpLibraryKeys.me(),
        queryFn: async ({ signal }) => {
            try {
                const res = await apiClient.get<{ servers: MemberServer[]; available?: AvailableService[] }>('/api/mcp-library/me', { signal });
                return [...(res?.servers ?? []), ...(res?.available ?? [])];
            } catch (e) {
                // Not signed in to an org, or the route is not there on an
                // older server: nothing to connect, which is not an error here.
                if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return [];
                throw toLibraryError(e, 'Your MCP connections could not be loaded.');
            }
        },
    });
}

export function useSaveMyMcpKey() {
    const qc = useQueryClient();
    return useMutation<{ connected: boolean }, McpLibraryError, { id: string } & ({ value: string } | { flowId: string })>({
        ...sensitiveMcpRequest,
        mutationFn: ({ id, ...body }) => libraryRequest(() => apiClient.put<{ connected: boolean }>(`/api/mcp-library/me/${encodeURIComponent(id)}/credential`, body, NO_RETRY), 'Your connection could not be saved.'),
        onSuccess: () => qc.invalidateQueries({ queryKey: mcpLibraryKeys.me() }),
    });
}

export function useDeleteMyMcpKey() {
    const qc = useQueryClient();
    return useMutation<{ connected: boolean }, McpLibraryError, string>({
        mutationFn: (id) => libraryRequest(() => apiClient.delete<{ connected: boolean }>(`/api/mcp-library/me/${encodeURIComponent(id)}/credential`, NO_RETRY), 'Your key could not be removed.'),
        onSuccess: () => qc.invalidateQueries({ queryKey: mcpLibraryKeys.me() }),
    });
}

// ── Server policy (server administrators) ───────────────────────────

export interface PolicyPayload {
    policy: OrgMcpPolicy;
    modes: RemoteMode[];
    officialHosts: string[];
}

export function useMcpPolicyQuery({ enabled = true }: { enabled?: boolean } = {}) {
    return useQuery<PolicyPayload, McpLibraryError>({
        queryKey: mcpLibraryKeys.policy(),
        queryFn: ({ signal }) => libraryRequest(() => apiClient.get<PolicyPayload>('/api/mcp-library/policy', { signal }), 'The server policy could not be loaded.'),
        enabled,
    });
}

export function useSaveMcpPolicy() {
    const qc = useQueryClient();
    return useMutation<{ policy: OrgMcpPolicy }, McpLibraryError, OrgMcpPolicy>({
        mutationFn: (policy) => libraryRequest(() => apiClient.put<{ policy: OrgMcpPolicy }>('/api/mcp-library/policy', policy, NO_RETRY), 'The policy could not be saved.'),
        onSuccess: () => qc.invalidateQueries({ queryKey: mcpLibraryKeys.all }),
    });
}
