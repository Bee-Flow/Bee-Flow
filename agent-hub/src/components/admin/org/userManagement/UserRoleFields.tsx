// The role part of the user form: the main role and the additional roles.

import type { Dispatch, SetStateAction } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { ExtraRolesChips, MainRoleRadios } from './RolePickers';
import { editedExtras, shownExtras } from './roleOptions';
import type { UserFormData } from './types';
import useRoleOptions from './useRoleOptions';

const NONE: string[] = [];

const LABEL = cx('mb-1.5 block font-medium text-[var(--ui-text-muted)]', TEXT_SM);
const HINT = cx('m-0 mb-1.5 text-[var(--ui-text-muted)]', TEXT_SM);

interface UserRoleFieldsProps {
    userData: UserFormData;
    setUserData: Dispatch<SetStateAction<UserFormData>>;
    t: TranslateFn;
}

/** Shown once the person has an organisation: the roles are that organisation's. */
export default function UserRoleFields({ userData, setUserData, t }: UserRoleFieldsProps) {
    const { options, users, extraLimit, ready } = useRoleOptions(userData.organizationId, t);
    const stored = (userData.id && users[userData.id]) || NONE;
    const selected = shownExtras(userData.extraRoles, stored, options, userData.orgRole);
    const mainLabel = t('admin_role_pick.main_role', 'Main role');
    // The new main role leaves the additional list: a role is one or the other.
    const pickMain = (roleId: string) => setUserData((p) => ({
        ...p,
        orgRole: roleId,
        extraRoles: editedExtras((p.extraRoles ?? stored).filter((id) => id !== roleId), stored),
    }));
    return (
        <div className="space-y-4">
            <div>
                <span className={LABEL}>{mainLabel}</span>
                <MainRoleRadios options={options} value={userData.orgRole} onChange={pickMain} label={mainLabel} t={t} />
            </div>
            <div>
                <span className={LABEL}>{t('admin_role_pick.extra_roles', 'Additional roles')}</span>
                <p className={HINT}>{t('admin_role_pick.extra_hint_user', 'Extra access on top of the main role. Organisation admin can only be a main role.')}</p>
                {ready ? (
                    <ExtraRolesChips
                        options={options}
                        main={userData.orgRole}
                        selected={selected}
                        onChange={(next) => setUserData((p) => ({ ...p, extraRoles: editedExtras(next, stored) }))}
                        limit={extraLimit}
                        t={t}
                    />
                ) : <p className={HINT}>{t('admin_role_pick.extra_loading', 'Loading the roles…')}</p>}
            </div>
        </div>
    );
}
