import { ChevronDown, ChevronRight, Edit2, Trash2, Users } from 'lucide-react';
import { GroupMemberAdd, GroupMembersList } from './GroupMembers';
import GroupSettings from './GroupSettings';
import { ORG_ROLES } from '@/config/orgRoles';
import OrgRoleChip from '../people/OrgRoleChip';
import { CHIP } from '@/components/shared/adminUi';
import { useTranslation } from '@/hooks/useTranslation';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { CustomTierMeta, OrgGroupRow, OrgMember } from '../useOrgDirectory';
import type { OrgGroups } from '../useOrgGroups';

interface GroupCardProps {
    group: OrgGroupRow;
    orgUsers: OrgMember[];
    customTiersMeta: CustomTierMeta[];
    groupsState: OrgGroups;
}

function GroupSummary({ group }: { group: OrgGroupRow }) {
    const { t } = useTranslation();
    const role = group.orgRole ? ORG_ROLES.find(r => r.id === group.orgRole) : null;
    return (
        <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
            {group.description || t('admin_org.users_no_description', 'No description')}
            {role && (
                <span className="ml-2"><OrgRoleChip role={role.id} /></span>
            )}
            {group.source === 'azure' && group.lastSyncedAt && (
                <span className={cx('ml-2 text-[var(--ui-text-subtle)]', TEXT_XS)}>{t('admin_org.users_last_synced', 'Last synced: {date}', { date: new Date(group.lastSyncedAt).toLocaleString() })}</span>
            )}
        </p>
    );
}

function GroupActions({ group, isSystem, groupsState }: { group: OrgGroupRow; isSystem: boolean; groupsState: OrgGroups }) {
    const { t } = useTranslation();
    const { setExpandedGroup, setEditingGroup, setEditGroupDesc, handleDeleteGroup, getGroupCount } = groupsState;
    const count = getGroupCount(group.id);
    return (
        <div className="flex shrink-0 items-center gap-1">
            <span className={cx('mr-1 flex items-center gap-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                <Users className="size-3.5" aria-hidden="true" />
                {count === 1 ? t('admin_org.users_member_one', '{count} member', { count }) : t('admin_org.users_member_other', '{count} members', { count })}
            </span>
            {!isSystem && (
                <>
                    <IconButton
                        size="sm"
                        icon={Edit2}
                        onClick={(e) => { e.stopPropagation(); setExpandedGroup(group.id); setEditingGroup(group.id); setEditGroupDesc(group.description || ''); }}
                        label={t('admin_org.users_edit_group', 'Edit group settings')}
                    />
                    {group.source !== 'azure' && (
                        <IconButton
                            size="sm"
                            icon={Trash2}
                            onClick={(e) => { e.stopPropagation(); handleDeleteGroup(group.id); }}
                            label={t('admin_org.users_delete_group', 'Delete group')}
                        />
                    )}
                </>
            )}
            {group.source === 'azure' && (
                <span className={cx('italic text-[var(--ui-text-muted)]', TEXT_XS)} title={t('admin_org.users_azure_managed_title', 'Managed by Azure AD · sync to update or remove')}>
                    {t('admin_org.users_managed', 'Managed')}
                </span>
            )}
        </div>
    );
}

/** One group on the Groups tab: its summary row and, expanded, its settings and members. */
export default function GroupCard({ group, orgUsers, customTiersMeta, groupsState }: GroupCardProps) {
    const { t } = useTranslation();
    const { expandedGroup, setExpandedGroup } = groupsState;
    const isSystem = group.id === 'admins' || group.id === 'users';
    const expanded = expandedGroup === group.id;
    return (
        <div data-testid="org-group-card" className={cx('rounded-[var(--ui-radius-lg)] border bg-[var(--ui-bg-surface)] transition-colors', expanded ? 'border-[var(--ui-border-strong)]' : 'border-[var(--ui-border)]')}>
            <div className="flex cursor-pointer items-start justify-between gap-3 p-4" onClick={() => setExpandedGroup(expanded ? null : group.id)}>
                <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                        {expanded ? <ChevronDown className="size-4 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" /> : <ChevronRight className="size-4 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />}
                        <span className={cx('truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>{group.name}</span>
                        {isSystem && (
                            <span className={CHIP}>{t('admin_org.users_system', 'System')}</span>
                        )}
                        {group.source === 'azure' && (
                            <span className={CHIP}>Azure AD</span>
                        )}
                    </div>
                    <GroupSummary group={group} />
                </div>
                <GroupActions group={group} isSystem={isSystem} groupsState={groupsState} />
            </div>
            {/* Expanded member list */}
            {expanded && (
                <div className="space-y-4 border-t border-[var(--ui-border)] px-4 py-4">
                    <GroupSettings group={group} customTiersMeta={customTiersMeta} groupsState={groupsState} />
                    <GroupMemberAdd group={group} orgUsers={orgUsers} groupsState={groupsState} />
                    <GroupMembersList group={group} groupsState={groupsState} />
                </div>
            )}
        </div>
    );
}
