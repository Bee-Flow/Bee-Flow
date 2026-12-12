// A person's or group's roles in a list row: the main role as a chip and, when
// there are more, "+N" with the names of the additional roles on hover and focus.

import { useTranslation } from '@/hooks/useTranslation';
import { CHIP } from '@/components/shared/adminUi';
import { Tooltip } from '@/ui/Tooltip';
import OrgRoleChip from './OrgRoleChip';
import { orgRoleLabel } from './orgRoleLabel';

/** What the lists need to name roles: custom role labels, and the additional roles per user and per group. */
export interface RoleDisplay {
    /** Custom role id to its label (a built-in role is named by orgRoleLabel). */
    names: Record<string, string>;
    userExtras: Record<string, string[]>;
    groupExtras: Record<string, string[]>;
}

interface RoleChipsProps {
    main: string | null | undefined;
    /** The additional roles (ids); the main role among them is left out. */
    extras?: readonly string[];
    names?: Record<string, string>;
}

/** The main role chip, then "+N" for the additional roles. */
export default function RoleChips({ main, extras = [], names = {} }: RoleChipsProps) {
    const { t } = useTranslation();
    const labels = extras.filter((id) => id !== main).map((id) => names[id] || orgRoleLabel(t, id));
    const also = labels.length > 0 ? t('admin_role_pick.also_has', 'Also: {roles}', { roles: labels.join(', ') }) : '';
    return (
        <>
            {main && <OrgRoleChip role={main} label={names[main]} />}
            {labels.length > 0 && (
                <Tooltip content={also}>
                    <button type="button" className={CHIP} aria-label={also} data-testid="people-extra-roles">+{labels.length}</button>
                </Tooltip>
            )}
        </>
    );
}
