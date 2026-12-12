// The roles of one organisation for the user and group editors, with who holds
// additional roles. Mounted only while an editor shows an organisation.

import { useOrgRoleAssignments, useOrgRolesCatalog } from '@/api/queries/orgRoles';
import type { TranslateFn } from '@/hooks/useTranslation';
import { roleOptionsFrom, type RoleOption } from './roleOptions';

export interface RoleOptions {
    options: RoleOption[];
    /** Stored additional roles per user and per group. */
    users: Record<string, string[]>;
    groups: Record<string, string[]>;
    /** How many additional roles one person or group may hold; 0 when unknown. */
    extraLimit: number;
    /** The roles and who holds them are read: until then the additional roles are not offered (a stored one would be dropped). */
    ready: boolean;
}

export default function useRoleOptions(orgId: string, t: TranslateFn): RoleOptions {
    const { catalog, loading: catalogLoading, error: catalogError } = useOrgRolesCatalog(orgId || null, !!orgId);
    const { assignments, loading: assignmentsLoading, error: assignmentsError } = useOrgRoleAssignments(orgId || null, !!orgId);
    const ready = !!orgId && !catalogLoading && !assignmentsLoading && !catalogError && !assignmentsError;
    return { options: roleOptionsFrom(catalog, t), users: assignments.users, groups: assignments.groups, extraLimit: catalog.limits.extraRoles || 0, ready };
}
