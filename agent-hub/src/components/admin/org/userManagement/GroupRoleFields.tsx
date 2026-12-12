// The role part of the group form: the main role every member inherits and the
// additional roles. A group without an organisation holds no organisation roles,
// so it keeps the built-in picker and no additional roles.

import type { Dispatch, SetStateAction } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { GroupRoleSelect } from '../orgUsers/GroupSettings';
import { ExtraRolesChips } from './RolePickers';
import { editedExtras, shownExtras } from './roleOptions';
import type { GroupFormData } from './types';
import useRoleOptions from './useRoleOptions';

const NONE: string[] = [];

interface GroupRoleFieldsProps {
    groupData: GroupFormData;
    setGroupData: Dispatch<SetStateAction<GroupFormData>>;
    t: TranslateFn;
}

/** The organisation's roles: the main one and the additional ones. */
function OrgGroupRoleFields({ groupData, setGroupData, t }: GroupRoleFieldsProps) {
    const { options, groups, extraLimit, ready } = useRoleOptions(groupData.organizationId || '', t);
    const stored = groups[groupData.id] || NONE;
    const main = groupData.orgRole || '';
    const pickMain = (_id: string, role: string) => setGroupData((p) => ({
        ...p,
        orgRole: role,
        extraRoles: editedExtras((p.extraRoles ?? stored).filter((id) => id !== role), stored),
    }));
    return (
        <>
            <GroupRoleSelect group={{ id: groupData.id, orgRole: groupData.orgRole }} options={options} onChange={pickMain} />
            <div>
                <span className={cx('mb-1.5 block font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('admin_role_pick.extra_roles', 'Additional roles')}</span>
                <p className={cx('m-0 mb-1.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_role_pick.extra_hint_group', 'Every member gets these on top of the main role. Organisation admin can only be a main role.')}</p>
                {ready ? (
                    <ExtraRolesChips
                        options={options}
                        main={main}
                        selected={shownExtras(groupData.extraRoles, stored, options, main)}
                        onChange={(next) => setGroupData((p) => ({ ...p, extraRoles: editedExtras(next, stored) }))}
                        limit={extraLimit}
                        t={t}
                    />
                ) : <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_role_pick.extra_loading', 'Loading the roles…')}</p>}
            </div>
        </>
    );
}

/** Edit only: the roles the members get. */
export default function GroupRoleFields({ groupData, setGroupData, t }: GroupRoleFieldsProps) {
    if (!groupData.organizationId) {
        return <GroupRoleSelect group={{ id: groupData.id, orgRole: groupData.orgRole }} onChange={(_id, role) => setGroupData((p) => ({ ...p, orgRole: role }))} />;
    }
    return <OrgGroupRoleFields groupData={groupData} setGroupData={setGroupData} t={t} />;
}
