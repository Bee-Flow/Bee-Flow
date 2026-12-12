// A refused role write, in plain words for the person at the screen.

import { RoleWriteError } from '@/api/queries/orgRoles';
import type { TranslateFn } from '@/hooks/useTranslation';

export function roleErrorText(t: TranslateFn, err: unknown): string {
    const code = err instanceof RoleWriteError ? err.code : undefined;
    switch (code) {
        case 'label_reserved': return t('admin_people.roles_err_label_reserved', 'A built-in role already has this name. Choose another name.');
        case 'label_taken': return t('admin_people.roles_err_label_taken', 'Another role in this organisation already has this name.');
        case 'custom_role_limit': return t('admin_people.roles_err_custom_limit', 'This organisation has reached its limit of custom roles.');
        case 'forbidden_permission':
        case 'unknown_permission': return t('admin_people.roles_err_permission', 'One of the chosen permissions cannot be given to a custom role.');
        case 'permission_not_held': return t('admin_people.roles_err_not_held', 'You cannot give a role permissions you do not have yourself.');
        case 'role_not_grantable': return t('admin_people.roles_err_not_grantable', 'You cannot hand out this role, because it holds permissions you do not have.');
        case 'main_only_role': return t('admin_people.roles_err_main_only', 'Organisation admin can only be a main role. Set it in the person’s editor under Users.');
        case 'extra_role_limit': return t('admin_people.roles_err_extra_limit', 'This person or group already has the most additional roles allowed.');
        default: return err instanceof Error && err.message ? err.message : t('admin_people.roles_err_generic', 'Something went wrong. Try again.');
    }
}
