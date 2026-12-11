// Organisation roles: built-in and custom roles, who holds them, and the writes
// that change them (Admin → People → Roles, the user and group editors).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';
import { errorBody, RefusedError } from '@/api/mutate';

/** How many hold a role: as main role, as additional role, and in pending invitations. */
export interface RoleCounts { mainUsers: number; mainGroups: number; extraUsers: number; extraGroups: number; invitations: number }

/** One row of GET /auth/org-roles. */
export interface OrgRoleRow {
    id: string;
    permissions: string[];
    custom: boolean;
    label?: string;
    description?: string;
    copiedFrom?: string | null;
    createdAt?: string;
    updatedAt?: string;
    counts?: RoleCounts;
}

/** A permission a custom role may hold, with its catalogue group. */
export interface GrantablePermission {
    id: string; name: string; description?: string; group: string;
    /** False: the caller does not hold it in this organisation, so cannot put it in a role. */
    held?: boolean;
}

export interface OrgRolesCatalog {
    roles: OrgRoleRow[];
    editablePermissions: string[];
    customGrantable: GrantablePermission[];
    limits: { customRoles: number; extraRoles: number };
}

export interface NamedRef { id: string; name: string }

/** GET /auth/org-roles/assignments. */
export interface OrgRoleAssignments {
    orgId: string | null;
    users: Record<string, string[]>;
    groups: Record<string, string[]>;
    byRole: Record<string, { mainUsers: NamedRef[]; mainGroups: NamedRef[]; extraUsers: NamedRef[]; extraGroups: NamedRef[] }>;
}

/** The answer of PUT /auth/users/:id/org-roles and PUT /auth/groups/:id/org-roles. */
export interface SubjectRolesResult { mainRole: string; orgId: string | null; roleIds: string[]; added: string[]; removed: string[] }

/** A refused write: the server's message, code and details (e.g. who still holds a role). */
export class RoleWriteError extends Error {
    constructor(message: string, readonly code?: string, readonly details?: unknown, readonly status?: number) { super(message); }
}

const EMPTY_CATALOG: OrgRolesCatalog = { roles: [], editablePermissions: [], customGrantable: [], limits: { customRoles: 0, extraRoles: 0 } };
const EMPTY_ASSIGNMENTS: OrgRoleAssignments = { orgId: null, users: {}, groups: {}, byRole: {} };

const orgRolesKeys = {
    all: ['orgAdmin', 'orgRolesV2'] as const,
    catalog: (orgId: string | null) => ['orgAdmin', 'orgRolesV2', 'catalog', orgId] as const,
    assignments: (orgId: string | null) => ['orgAdmin', 'orgRolesV2', 'assignments', orgId] as const,
};

const orgQuery = (orgId: string | null) => ({ orgId: orgId || undefined });

async function refusedAsRoleError<T>(call: () => Promise<T>, fallback: string): Promise<T> {
    try {
        return await call();
    } catch (err) {
        if (!(err instanceof RefusedError)) throw err;
        const body = (errorBody(err) ?? {}) as { error?: string; code?: string; details?: unknown };
        throw new RoleWriteError(body.error || fallback, body.code, body.details, err.status);
    }
}

/** Every role of the organisation (built-in first, then custom) and what a custom role may hold. */
export function useOrgRolesCatalog(orgId: string | null, enabled = true) {
    const query = useQuery<OrgRolesCatalog, Error>({
        queryKey: orgRolesKeys.catalog(orgId),
        enabled,
        retry: false,
        staleTime: 0,
        queryFn: async () => {
            const body = await apiJson<'GET /auth/org-roles', Partial<OrgRolesCatalog>>('GET /auth/org-roles', { query: orgQuery(orgId) });
            return {
                roles: Array.isArray(body.roles) ? body.roles : [],
                editablePermissions: Array.isArray(body.editablePermissions) ? body.editablePermissions : [],
                customGrantable: Array.isArray(body.customGrantable) ? body.customGrantable : [],
                limits: body.limits ?? EMPTY_CATALOG.limits,
            };
        },
    });
    return { catalog: query.data ?? EMPTY_CATALOG, loading: query.isPending && enabled, error: query.error };
}

async function readAssignments(orgId: string | null): Promise<OrgRoleAssignments> {
    const body = await apiJson<'GET /auth/org-roles/assignments', Partial<OrgRoleAssignments>>('GET /auth/org-roles/assignments', { query: orgQuery(orgId) });
    return { ...EMPTY_ASSIGNMENTS, ...body };
}

/** Read the assignments again right now: a change of one subject's list starts from what is stored, not from the screen. */
export function useFreshAssignments(orgId: string | null): () => Promise<OrgRoleAssignments> {
    const client = useQueryClient();
    return () => client.fetchQuery({ queryKey: orgRolesKeys.assignments(orgId), queryFn: () => readAssignments(orgId), staleTime: 0 });
}

/** Who holds which role, per user, per group and per role. */
export function useOrgRoleAssignments(orgId: string | null, enabled = true) {
    const query = useQuery<OrgRoleAssignments, Error>({
        queryKey: orgRolesKeys.assignments(orgId),
        enabled,
        retry: false,
        staleTime: 0,
        queryFn: () => readAssignments(orgId),
    });
    return { assignments: query.data ?? EMPTY_ASSIGNMENTS, loading: query.isPending && enabled, error: query.error };
}

/** Refresh the role list and the assignments: after a user or group was saved or deleted, their counts changed. */
export function useRefreshOrgRoles(): () => Promise<void> {
    const client = useQueryClient();
    return () => client.invalidateQueries({ queryKey: orgRolesKeys.all });
}

/** The writes of the roles screen. Each one refreshes the role list and the assignments. */
export function useOrgRoleWrites(orgId: string | null) {
    const client = useQueryClient();
    const refresh = () => client.invalidateQueries({ queryKey: orgRolesKeys.all });
    const q = orgQuery(orgId);

    const createRole = useMutation<OrgRoleRow, Error, { label: string; description?: string; permissions?: string[]; copyOf?: string }>({
        mutationFn: (body) => refusedAsRoleError(
            async () => (await apiJson<'POST /auth/org-roles', { role: OrgRoleRow }>('POST /auth/org-roles', { query: q, body })).role,
            'Could not create this role.'),
        onSuccess: refresh,
    });
    const updateRole = useMutation<OrgRoleRow, Error, { roleId: string; label?: string; description?: string; permissions?: string[] }>({
        mutationFn: ({ roleId, ...body }) => refusedAsRoleError(
            async () => (await apiJson<'PATCH /auth/org-roles/{roleId}', { role: OrgRoleRow }>('PATCH /auth/org-roles/{roleId}', { params: { roleId }, query: q, body })).role,
            'Could not save this role.'),
        onSuccess: refresh,
    });
    /** A built-in role: replaces its editable permissions. */
    const setBuiltinPermissions = useMutation<unknown, Error, { roleId: string; permissions: string[] }>({
        mutationFn: ({ roleId, permissions }) => refusedAsRoleError(
            () => apiJson('PUT /auth/org-roles/{roleId}', { params: { roleId }, query: q, body: { permissions } }),
            'Could not save this role.'),
        onSuccess: refresh,
    });
    const deleteRole = useMutation<unknown, Error, { roleId: string }>({
        mutationFn: ({ roleId }) => refusedAsRoleError(
            () => apiJson('DELETE /auth/org-roles/{roleId}', { params: { roleId }, query: q }),
            'Could not delete this role.'),
        onSuccess: refresh,
    });
    /** The ADDITIONAL roles of a user (the main role is set through PUT /auth/users/:id). */
    const setUserRoles = useMutation<SubjectRolesResult, Error, { userId: string; roleIds: string[] }>({
        mutationFn: ({ userId, roleIds }) => refusedAsRoleError(
            () => apiJson<'PUT /auth/users/{id}/org-roles', SubjectRolesResult>('PUT /auth/users/{id}/org-roles', { params: { id: userId }, query: q, body: { roleIds } }),
            'Could not save the roles of this person.'),
        onSuccess: refresh,
    });
    /** The ADDITIONAL roles of a group (the main role is set through PUT /auth/groups/:id). */
    const setGroupRoles = useMutation<SubjectRolesResult, Error, { groupId: string; roleIds: string[] }>({
        mutationFn: ({ groupId, roleIds }) => refusedAsRoleError(
            () => apiJson<'PUT /auth/groups/{id}/org-roles', SubjectRolesResult>('PUT /auth/groups/{id}/org-roles', { params: { id: groupId }, query: q, body: { roleIds } }),
            'Could not save the roles of this group.'),
        onSuccess: refresh,
    });
    return { createRole, updateRole, setBuiltinPermissions, deleteRole, setUserRoles, setGroupRoles, refresh };
}
