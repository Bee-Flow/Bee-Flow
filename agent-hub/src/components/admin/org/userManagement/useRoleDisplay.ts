// What the user and group lists need to name roles: the labels of the
// organisation's custom roles and who holds additional roles.

import { useOrgRoleAssignments, useOrgRolesCatalog } from '@/api/queries/orgRoles';
import type { RoleDisplay } from '../people/RoleChips';

/** Read only while `enabled` (the lists are on screen and the viewer manages people). */
export default function useRoleDisplay(orgId: string | null, enabled: boolean): RoleDisplay {
    const { catalog } = useOrgRolesCatalog(orgId, enabled);
    const { assignments } = useOrgRoleAssignments(orgId, enabled);
    const names: Record<string, string> = {};
    for (const role of catalog.roles) if (role.custom && role.label) names[role.id] = role.label;
    return { names, userExtras: assignments.users, groupExtras: assignments.groups };
}
