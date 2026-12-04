import { Search, Send, UserPlus, Users } from 'lucide-react';
import InviteForm from './InviteForm';
import OrgMemberRow from './OrgMemberRow';
import PendingInvitations from './PendingInvitations';
import { useTranslation } from '@/hooks/useTranslation';
import type { UseUserFiltersReturn } from '@/hooks/useUserFilters';
import UserFilterBar from '../../shared/UserFilterBar';
import OrgHealthBanner from '../OrgHealthBanner';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';
import type { OrgDirectory, OrgGroupRow, OrgMember } from '../useOrgDirectory';
import type { OrgGroups } from '../useOrgGroups';
import type { OrgInvitations } from '../useOrgInvitations';
import type { OrgMemberRoles } from '../useOrgMemberRoles';

interface UsersSectionProps {
    directory: OrgDirectory;
    /** Members without the system rows. */
    orgUsers: OrgMember[];
    orgGroups: OrgGroupRow[];
    groupsState: OrgGroups;
    invites: OrgInvitations;
    memberRoles: OrgMemberRoles;
    /** Owned by the panel, so the filters survive a switch to another tab. */
    userFilters: UseUserFiltersReturn;
    /** Leave for the Groups tab (optionally straight into its create form). */
    onGoToGroups: (createGroup?: boolean) => void;
    /** Whether the viewer may change this member's account; a row without it is read-only. */
    canManageMember: (member: OrgMember) => boolean;
}

function NoMembersYet({ onManageGroups }: { onManageGroups: () => void }) {
    const { t } = useTranslation();
    return (
        <EmptyState
            icon={Users}
            title={t('admin.org_no_users', 'No users yet')}
            message={t('admin.org_no_users_desc', 'Users will appear here once they are assigned to your organisation. Add users via the admin panel or invite them by sharing a signup link.')}
            // Invite User in the header is the view's one primary action.
            action={<Button variant="secondary" icon={UserPlus} onClick={onManageGroups}>{t('admin_org.users_manage_groups', 'Manage Groups')}</Button>}
        />
    );
}

/**
 * The Users tab: connector health, the invite form,
 * the filtered member list and the pending invitations.
 */
export default function UsersSection({ directory, orgUsers, orgGroups, groupsState, invites, memberRoles, userFilters, onGoToGroups, canManageMember }: UsersSectionProps) {
    const { t } = useTranslation();
    const { usageByUser } = directory;
    // The hook filters its input without mapping it, so every row is a member.
    const filteredOrgUsers = userFilters.filtered as OrgMember[];
    const pendingInvitations = invites.invitations.filter(i => i.status === 'pending');
    const { setGroupAssignOpenFor } = groupsState;
    const openCreateGroup = () => { setGroupAssignOpenFor(null); onGoToGroups(true); };

    return (
        <>
        {/* Connector-health blockers (pending approvals / org-level
            blocks). Renders null for healthy or non-connector orgs. */}
        <OrgHealthBanner />
        {/* No auto-approve switch: its one home is Preferred sign-in method. */}
        <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]">
            <div className="flex items-center justify-between gap-4 border-b border-[var(--ui-border)] px-5 py-4">
                <div className="min-w-0">
                    <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('admin.org_members_title', 'Organisation Members')}</h3>
                    <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin.org_members_desc', 'Manage roles and group assignments for users in your organisation')}</p>
                </div>
                <Button variant="primary" size="sm" icon={Send} onClick={() => { invites.setShowInviteForm(v => !v); invites.setInviteResult(null); }}>
                    {t('admin.org_invite_user', 'Invite User')}
                </Button>
            </div>

            {invites.showInviteForm && <InviteForm {...invites} />}
            {orgUsers.length === 0 ? (
                // A refused list is not an empty organisation: the panel shows its notice instead.
                !directory.notOrgAdmin && <NoMembersYet onManageGroups={() => onGoToGroups()} />
            ) : (
                <>
                    <UserFilterBar
                        filters={userFilters.filters}
                        setFilter={userFilters.setFilter}
                        clear={userFilters.clear}
                        active={userFilters.active}
                        shownCount={filteredOrgUsers.length}
                        totalCount={orgUsers.length}
                        groups={orgGroups}
                    />
                    {filteredOrgUsers.length === 0 ? (
                        <EmptyState icon={Search} message={t('admin.org_no_matches', 'No users match the current filters.')} />
                    ) : (
                        <div className="divide-y divide-[var(--ui-border)]">
                            {filteredOrgUsers.map(u => (
                                <OrgMemberRow
                                    key={u.id}
                                    member={u}
                                    orgGroups={orgGroups}
                                    usage={usageByUser.get(u.id)}
                                    groupsState={groupsState}
                                    memberRoles={memberRoles}
                                    onCreateGroup={openCreateGroup}
                                    manageable={canManageMember(u)}
                                />
                            ))}
                        </div>
                    )}
                </>
            )}

            {/* Pending Invitations */}
            {pendingInvitations.length > 0 && (
                <PendingInvitations pending={pendingInvitations} onRevoke={invites.handleRevokeInvite} />
            )}
        </div>
        </>
    );
}
