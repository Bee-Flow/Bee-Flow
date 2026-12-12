import { canUserEditRoles } from '../orgUsers/roleEditing';
import RolesSection from '../orgUsers/RolesSection';
import { isHomeOrgAdmin, isPlatformAdmin } from '@/utils/adminAccess';
import type { AdminCurrentUser, AdminUser } from './types';

interface OrgRolesSectionProps {
    users?: AdminUser[];
    currentUser: AdminCurrentUser | null | undefined;
}

/** The organisation's roles: who has each, what it grants, and (for an organisation admin) the drawers that change them. */
export default function OrgRolesSection({ currentUser }: OrgRolesSectionProps) {
    const canEdit = isPlatformAdmin(currentUser) || isHomeOrgAdmin(currentUser) || canUserEditRoles(currentUser as { isAdmin?: boolean; orgRole?: string | null });
    return <RolesSection canEditRoles={canEdit} />;
}
