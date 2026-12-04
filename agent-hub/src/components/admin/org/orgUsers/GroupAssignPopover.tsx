import { Check, Plus, UserPlus } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { SearchField } from '@/ui/fields';
import type { OrgGroupRow } from '../useOrgDirectory';
import type { OrgGroups } from '../useOrgGroups';

interface GroupAssignPopoverProps {
    userId: string;
    /** The member's current group ids. */
    userGroups: string[];
    orgGroups: OrgGroupRow[];
    groupsState: OrgGroups;
    /** Close the popover and open the Groups tab's create form. */
    onCreateGroup: () => void;
}

/** Selected first, then alphabetical within each segment. */
function sortGroupsForMember(orgGroups: OrgGroupRow[], userGroups: string[], search: string): OrgGroupRow[] {
    const q = search.trim().toLowerCase();
    const matches = q ? orgGroups.filter(g => (g.name || '').toLowerCase().includes(q)) : orgGroups;
    return [...matches].sort((a, b) => {
        const aSel = userGroups.includes(a.id) ? 0 : 1;
        const bSel = userGroups.includes(b.id) ? 0 : 1;
        if (aSel !== bSel) return aSel - bSel;
        return (a.name || '').localeCompare(b.name || '');
    });
}

/** One toggle per matching group, the member's own groups first. */
function GroupOptions({ userId, userGroups, orgGroups, groupsState }: Omit<GroupAssignPopoverProps, 'onCreateGroup'>) {
    const { t } = useTranslation();
    const { groupAssignSearch, getGroupCount, handleUserGroupToggle } = groupsState;
    const sorted = sortGroupsForMember(orgGroups, userGroups, groupAssignSearch);
    if (sorted.length === 0) {
        return <div className={cx('px-3 py-3 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin.org_assign_groups_no_match', 'No groups match your search.')}</div>;
    }
    return sorted.map(g => {
        const isMember = userGroups.includes(g.id);
        const memberCount = getGroupCount(g.id);
        return (
            <button
                key={g.id}
                type="button"
                onClick={() => handleUserGroupToggle(userId, g.id, userGroups)}
                aria-pressed={isMember}
                className={cx(
                    'flex w-full cursor-pointer items-center gap-2 rounded-[var(--ui-radius-sm)] px-2 py-1.5 text-left transition-colors',
                    isMember ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-hover)]',
                    TEXT_MD, FOCUS_RING,
                )}
            >
                <span className={cx('flex size-4 shrink-0 items-center justify-center rounded-[4px] border', isMember ? 'border-[var(--ui-primary)] bg-[var(--ui-primary)]' : 'border-[var(--ui-border-strong)]')}>
                    {isMember && <Check className="size-3 text-[var(--ui-on-primary)]" strokeWidth={3} aria-hidden="true" />}
                </span>
                <span className="min-w-0 flex-1 truncate text-[var(--ui-text)]" title={g.name}>{g.name}</span>
                <span className={cx('tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}>{memberCount}</span>
            </button>
        );
    });
}

/** The open popover: search (for more than five groups), one toggle per group, and a way to create one. */
function GroupAssignMenu({ userId, userGroups, orgGroups, groupsState, onCreateGroup }: GroupAssignPopoverProps) {
    const { t } = useTranslation();
    const { groupAssignSearch, setGroupAssignSearch } = groupsState;
    return (
        <div className="absolute right-0 top-full z-50 mt-1 w-72 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] shadow-[var(--ui-shadow-float)]">
            <div className="flex items-center justify-between border-b border-[var(--ui-border)] px-3 py-2">
                <div className={cx('font-semibold text-[var(--ui-text)]', TEXT_SM)}>{t('admin.org_assign_groups_title', 'Groups')}</div>
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>
                    {t('admin.org_assign_groups_selected', '{count} selected', { count: userGroups.length })}
                </span>
            </div>
            {orgGroups.length > 5 && (
                <div className="px-2 pt-2">
                    <SearchField
                        autoFocus
                        value={groupAssignSearch}
                        onChange={setGroupAssignSearch}
                        label={t('admin.org_assign_groups_search', 'Search groups…')}
                    />
                </div>
            )}
            <div className="max-h-60 overflow-auto p-1">
                {orgGroups.length === 0 ? (
                    <div className="px-3 py-4 text-center">
                        <div className={cx('mb-2 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin.org_assign_groups_none', 'No groups in this organisation yet.')}</div>
                        <Button variant="secondary" size="sm" icon={Plus} onClick={onCreateGroup}>
                            {t('admin.org_new_group', 'Create New Group')}
                        </Button>
                    </div>
                ) : <GroupOptions userId={userId} userGroups={userGroups} orgGroups={orgGroups} groupsState={groupsState} />}
            </div>
            {orgGroups.length > 0 && (
                <div className="border-t border-[var(--ui-border)] px-1 py-1">
                    <Button variant="ghost" size="sm" icon={Plus} onClick={onCreateGroup} className="w-full justify-start">
                        {t('admin.org_new_group', 'Create New Group')}
                    </Button>
                </div>
            )}
        </div>
    );
}

/** A member row's group assignment: the toggle button and its click-to-open popover. */
export default function GroupAssignPopover({ userId, userGroups, orgGroups, groupsState, onCreateGroup }: GroupAssignPopoverProps) {
    const { t } = useTranslation();
    const { groupAssignOpenFor, setGroupAssignOpenFor, setGroupAssignSearch, groupAssignRef } = groupsState;
    const open = groupAssignOpenFor === userId;

    return (
        <div className="relative" ref={open ? groupAssignRef : null}>
            {/* Hand-built: the icon carries the member's group count beside it. */}
            <button
                type="button"
                onClick={() => {
                    setGroupAssignOpenFor(prev => prev === userId ? null : userId);
                    setGroupAssignSearch('');
                }}
                className={cx(
                    'inline-flex h-[var(--ui-height-control-sm)] min-w-[var(--ui-height-control-sm)] items-center justify-center gap-1.5 rounded-[var(--ui-radius-md)] px-2 transition-colors',
                    open
                        ? 'bg-[var(--ui-bg-selected)] text-[var(--ui-text)]'
                        : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]',
                    FOCUS_RING,
                )}
                title={t('admin.org_assign_groups', 'Assign groups')}
            >
                <UserPlus className="size-4" strokeWidth={1.75} aria-hidden="true" />
                {userGroups.length > 0 && (
                    <span className={cx('font-semibold tabular-nums', TEXT_XS)}>{userGroups.length}</span>
                )}
            </button>
            {open && (
                <GroupAssignMenu
                    userId={userId}
                    userGroups={userGroups}
                    orgGroups={orgGroups}
                    groupsState={groupsState}
                    onCreateGroup={onCreateGroup}
                />
            )}
        </div>
    );
}
