import { Mail, Plus, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import OrgRoleChip from '../people/OrgRoleChip';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { SearchField } from '@/ui/fields';
import type { OrgGroupRow, OrgMember } from '../useOrgDirectory';
import type { OrgGroups } from '../useOrgGroups';

interface GroupMembersProps {
    group: OrgGroupRow;
    orgUsers: OrgMember[];
    groupsState: OrgGroups;
}

/** Members of the org not yet in the group (same org as the group), narrowed by the search. */
function addCandidates(orgUsers: OrgMember[], group: OrgGroupRow) {
    return orgUsers
        .filter(u => !(Array.isArray(u.groups) ? u.groups : []).includes(group.id))
        .filter(u => group.organizationId ? u.organizationId === group.organizationId : true);
}

function matchesSearch(u: OrgMember, q: string) {
    return !q
        || (u.displayName || '').toLowerCase().includes(q)
        || (u.username || '').toLowerCase().includes(q)
        || (u.email || '').toLowerCase().includes(q);
}

/** Add member directly from the group view (BFSF-219). */
export function GroupMemberAdd({ group, orgUsers, groupsState }: GroupMembersProps) {
    const { t } = useTranslation();
    const { memberAddGroupId, setMemberAddGroupId, memberAddSearch, setMemberAddSearch, memberBusy, addGroupMember } = groupsState;

    const renderCandidates = () => {
        const candidates = addCandidates(orgUsers, group);
        const q = memberAddSearch.trim().toLowerCase();
        const shown = candidates.filter(u => matchesSearch(u, q)).slice(0, 20);
        if (candidates.length === 0) {
            return <p className={cx('m-0 py-1.5 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin.org_group_all_added', 'Everyone is already a member')}</p>;
        }
        return shown.map(u => (
            <button key={u.id} type="button" disabled={memberBusy} onClick={() => addGroupMember(group.id, u.id)}
                className={cx('flex w-full items-center gap-2 rounded-[var(--ui-radius-sm)] px-2 py-1.5 text-left hover:bg-[var(--ui-bg-hover)] disabled:opacity-50', FOCUS_RING)}>
                <span className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{u.displayName || u.username}</span>
                {u.email && <span className={cx('truncate text-[var(--ui-text-muted)]', TEXT_SM)}>{u.email}</span>}
                <Plus className="ml-auto size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
            </button>
        ));
    };

    return (
        <div className="mb-3">
            {memberAddGroupId === group.id ? (
                <div className="rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-2">
                    <SearchField
                        autoFocus
                        value={memberAddSearch}
                        onChange={setMemberAddSearch}
                        label={t('admin.org_group_add_member_search', 'Search users to add…')}
                        wrapperClassName="mb-1.5"
                    />
                    <div className="max-h-40 space-y-1 overflow-y-auto">
                        {renderCandidates()}
                    </div>
                    <Button variant="ghost" size="sm" className="mt-1.5" onClick={() => { setMemberAddGroupId(null); setMemberAddSearch(''); }}>
                        {t('common.close', 'Close')}
                    </Button>
                </div>
            ) : (
                <Button variant="secondary" size="sm" icon={Plus} onClick={() => { setMemberAddGroupId(group.id); setMemberAddSearch(''); }}>
                    {t('admin.org_group_add_member', 'Add member')}
                </Button>
            )}
        </div>
    );
}

/** The group's current members, each removable. */
export function GroupMembersList({ group, groupsState }: Omit<GroupMembersProps, 'orgUsers'>) {
    const { t } = useTranslation();
    const { getGroupMembers, memberBusy, removeGroupMember } = groupsState;
    const members = getGroupMembers(group.id);
    if (members.length === 0) {
        return (
            <p className={cx('m-0 py-2 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('admin.org_group_no_members', 'No members in this group')}
            </p>
        );
    }
    return (
        <div className="space-y-1.5">
            <p className={cx('m-0 mb-2 font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>
                {t('admin.org_group_members', 'Members')} ({members.length})
            </p>
            {members.map(m => (
                <div key={m.id} className="flex items-center gap-3 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2">
                    <div className={cx('flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--ui-bg-surface)] font-semibold text-[var(--ui-text)]', TEXT_XS)} aria-hidden="true">
                        {(m.displayName || m.username || '?').charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                        <p className={cx('m-0 truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{m.displayName || m.username}</p>
                        {m.email && (
                            <p className={cx('m-0 flex min-w-0 items-center gap-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                                <Mail className="size-3 shrink-0" aria-hidden="true" />
                                <span className="truncate">{m.email}</span>
                            </p>
                        )}
                    </div>
                    <div className="shrink-0">
                        <OrgRoleChip role={group.orgRole || m.orgRole || m.role} />
                    </div>
                    <IconButton
                        size="sm"
                        icon={X}
                        disabled={memberBusy}
                        onClick={() => removeGroupMember(group.id, m.id)}
                        label={t('admin.org_group_remove_member', 'Remove from group')}
                    />
                </div>
            ))}
        </div>
    );
}
