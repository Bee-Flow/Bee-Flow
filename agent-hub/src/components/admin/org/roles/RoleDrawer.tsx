import { useState } from 'react';
import { useFreshAssignments } from '@/api/queries/orgRoles';
import type { OrgRoleAssignments, OrgRoleRow, OrgRolesCatalog, useOrgRoleWrites } from '@/api/queries/orgRoles';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { Tag } from '@/ui/Tag';
import { Tabs, tabPanelId } from '@/ui/Tabs';
import RoleAssignedTab from './RoleAssignedTab';
import RoleDetailsTab from './RoleDetailsTab';
import RolePermissionsTab from './RolePermissionsTab';
import { roleErrorText } from './roleErrors';
import { editableOf, holders, roleName, sameSet } from './roleModel';

export type RoleTab = 'permissions' | 'assigned' | 'details';

interface RoleDrawerProps {
    role: OrgRoleRow;
    tab: RoleTab;
    onTab: (tab: RoleTab) => void;
    catalog: OrgRolesCatalog;
    assignments: OrgRoleAssignments;
    orgId: string | null;
    canEdit: boolean;
    writes: ReturnType<typeof useOrgRoleWrites>;
    onClose: () => void;
    onDuplicate: () => void;
}

/** Hand the role to a user or group as an additional role, or take it away: the subject's other additional roles stay as they are. */
function useRoleAssign(roleId: string, orgId: string | null, writes: ReturnType<typeof useOrgRoleWrites>) {
    const { t } = useTranslation();
    const [assignError, setAssignError] = useState('');
    const fresh = useFreshAssignments(orgId);
    const change = async (subject: { kind: 'user' | 'group'; id: string }, add: boolean) => {
        setAssignError('');
        try {
            // Another admin may have changed this subject's roles since the screen loaded: start from what is stored.
            const stored = await fresh();
            const now = (subject.kind === 'user' ? stored.users : stored.groups)[subject.id] ?? [];
            const roleIds = add ? [...now.filter((r) => r !== roleId), roleId] : now.filter((r) => r !== roleId);
            if (subject.kind === 'user') await writes.setUserRoles.mutateAsync({ userId: subject.id, roleIds });
            else await writes.setGroupRoles.mutateAsync({ groupId: subject.id, roleIds });
        } catch (err) {
            setAssignError(roleErrorText(t, err));
        }
    };
    return { change, assignError };
}

/** The drawer on the right: one role, with its permissions, who has it, and its details. */
export default function RoleDrawer({ role, tab, onTab, catalog, assignments, orgId, canEdit, writes, onClose, onDuplicate }: RoleDrawerProps) {
    const { t } = useTranslation();
    const [draft, setDraft] = useState<string[] | null>(null);
    const [permError, setPermError] = useState('');
    const { change, assignError } = useRoleAssign(role.id, orgId, writes);

    const saved = role.custom ? role.permissions : editableOf(role, catalog);
    const current = draft ?? saved;
    const dirty = draft !== null && !sameSet(draft, saved);
    const saving = writes.updateRole.isPending || writes.setBuiltinPermissions.isPending;
    const assigning = writes.setUserRoles.isPending || writes.setGroupRoles.isPending;
    const count = holders(role.counts);

    const toggle = (id: string) => {
        setPermError('');
        setDraft(current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);
    };
    const save = async () => {
        setPermError('');
        try {
            if (role.custom) await writes.updateRole.mutateAsync({ roleId: role.id, permissions: current });
            else await writes.setBuiltinPermissions.mutateAsync({ roleId: role.id, permissions: current });
            setDraft(null);
        } catch (err) {
            setPermError(roleErrorText(t, err));
        }
    };

    const showFooter = tab === 'permissions' && dirty;
    return (
        <Drawer
            open
            onClose={onClose}
            size="wide"
            title={roleName(t, role)}
            footer={showFooter ? (
                <>
                    <Button variant="ghost" onClick={() => { setDraft(null); setPermError(''); }} disabled={saving}>{t('admin_people.roles_cancel', 'Cancel')}</Button>
                    <Button variant="primary" onClick={save} busy={saving}>{t('admin_people.roles_save', 'Save')}</Button>
                </>
            ) : undefined}
        >
            <div className="flex flex-col gap-4">
                <div className="flex items-center gap-2">
                    <Tag label={role.custom ? t('admin_people.roles_tag_custom', 'Custom') : t('admin_people.roles_tag_builtin', 'Built-in')} />
                </div>
                <Tabs<RoleTab>
                    idPrefix="role"
                    label={t('admin_people.roles_drawer_tabs', 'Role sections')}
                    value={tab}
                    onChange={onTab}
                    items={[
                        { id: 'permissions', label: t('admin_people.roles_tab_permissions', 'Permissions') },
                        { id: 'assigned', label: t('admin_people.roles_tab_assigned', 'Assigned to'), count: count.people + count.groups },
                        { id: 'details', label: t('admin_people.roles_tab_details', 'Details') },
                    ]}
                />
                <div role="tabpanel" id={tabPanelId('role', tab)} aria-labelledby={`role-tab-${tab}`}>
                    {tab === 'permissions' && (
                        <RolePermissionsTab role={role} catalog={catalog} selected={current} onToggle={toggle} canEdit={canEdit} busy={saving} error={permError} />
                    )}
                    {tab === 'assigned' && (
                        <RoleAssignedTab
                            role={role}
                            assignments={assignments}
                            orgId={orgId}
                            canEdit={canEdit}
                            busy={assigning}
                            error={assignError}
                            onAssign={(s) => change(s, true)}
                            onRemove={(s) => change(s, false)}
                        />
                    )}
                    {tab === 'details' && (
                        <RoleDetailsTab role={role} canEdit={canEdit} writes={writes} onDuplicate={onDuplicate} onDeleted={onClose} onShowAssigned={() => onTab('assigned')} />
                    )}
                </div>
            </div>
        </Drawer>
    );
}
