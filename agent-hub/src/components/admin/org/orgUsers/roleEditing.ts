/** The member as far as the role-editing rule reads them. */
interface RoleEditor {
    isAdmin?: boolean;
    orgRole?: string | null;
}

/**
 * Only an org admin may reshape what a role grants: the server refuses the
 * PUT for anyone else, so offering the toggles would be a lie.
 */
export function canUserEditRoles(user: RoleEditor | null | undefined): boolean {
    return !!(user?.isAdmin || ['org_admin', 'admin'].includes(user?.orgRole ?? ''));
}
