// The legacy parts of the group form, for platform administrators only: the
// server-wide roles and the single permissions. Organisation roles (the main
// role and the additional ones) are the way to give access in an organisation.

import type { Dispatch, SetStateAction } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import Disclosure from '@/components/shared/Disclosure';
import { cx, TEXT_MD } from '@/ui/cx';
import { Checkbox } from '@/ui/fields';
import { FIELD_LABEL } from './UserModalParts';
import type { AdminCurrentUser, AdminPermission, AdminRole, GroupFormData } from './types';

interface GroupAdvancedFieldsProps {
    groupData: GroupFormData;
    setGroupData: Dispatch<SetStateAction<GroupFormData>>;
    permissions: AdminPermission[];
    roles: AdminRole[];
    isFullAdmin: boolean | undefined;
    currentUser?: AdminCurrentUser | null;
    /** The viewer is a platform administrator: no one else sees this part. */
    isPlatformAdmin: boolean;
    t: TranslateFn;
}

const BOX = 'grid max-h-40 grid-cols-2 gap-2 overflow-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-2';
const ROW = 'flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-sm)] p-1 hover:bg-[var(--ui-bg-hover)]';

export default function GroupAdvancedFields({ groupData, setGroupData, permissions, roles, isFullAdmin, currentUser, isPlatformAdmin, t }: GroupAdvancedFieldsProps) {
    if (!isPlatformAdmin) return null;
    const held = currentUser?.permissions || [];
    return (
        <Disclosure
            title={t('admin_role_pick.advanced', 'Advanced')}
            hint={t('admin_role_pick.advanced_hint', 'Server-wide roles and single permissions. Use the roles above to give access in an organisation.')}
        >
            <div className="space-y-4 pt-3">
                <div><span className={cx(FIELD_LABEL, 'mb-2')}>{t('admin_org.group_modal_permissions', 'Permissions')}</span>
                    <div className={BOX}>
                        {permissions.filter(p => isFullAdmin || held.includes(p.id)).map(p => (
                            <label key={p.id} className={ROW}>
                                <Checkbox checked={groupData.permissions.includes(p.id)} onChange={e => setGroupData(prev => ({ ...prev, permissions: e.target.checked ? [...prev.permissions, p.id] : prev.permissions.filter(x => x !== p.id) }))} />
                                <span className={cx('text-[var(--ui-text)]', TEXT_MD)}>{p.name}</span>
                            </label>
                        ))}
                    </div>
                </div>
                <div><span className={cx(FIELD_LABEL, 'mb-2')}>{t('admin_org.group_modal_roles', 'Assigned Roles')}</span>
                    <div className={BOX}>
                        {roles.filter(r => isFullAdmin || (r.permissions || []).every(rp => held.includes(rp))).map(r => (
                            <label key={r.id} className={ROW}>
                                <Checkbox checked={groupData.roles?.includes(r.id)} onChange={e => setGroupData(prev => ({ ...prev, roles: e.target.checked ? [...(prev.roles || []), r.id] : (prev.roles || []).filter(x => x !== r.id) }))} />
                                <span className={cx('text-[var(--ui-text)]', TEXT_MD)}>{r.name}</span>
                            </label>
                        ))}
                    </div>
                </div>
            </div>
        </Disclosure>
    );
}
