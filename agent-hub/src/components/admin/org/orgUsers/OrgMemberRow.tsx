import { Check, Clock, Edit2, Mail, X } from 'lucide-react';
import GroupAssignPopover from './GroupAssignPopover';
import BudgetEditor from './BudgetEditor';
import MemberImageLimitsPopover from './MemberImageLimitsPopover';
import { ORG_ROLES } from '@/config/orgRoles';
import { useTranslation } from '@/hooks/useTranslation';
import { useDeploymentMode } from '@/hooks/useDeploymentMode';
import { API_BASE } from '@/utils/helpers';
import OrgRoleChip from '../people/OrgRoleChip';
import { CHIP_WARNING } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Select } from '@/ui/fields';
import type { MemberUsage, OrgGroupRow, OrgMember } from '../useOrgDirectory';
import type { OrgGroups } from '../useOrgGroups';
import type { OrgMemberRoles } from '../useOrgMemberRoles';
import { orgRoleLabel } from '../people/orgRoleLabel';

interface OrgMemberRowProps {
    member: OrgMember;
    orgGroups: OrgGroupRow[];
    usage: MemberUsage | undefined;
    groupsState: OrgGroups;
    memberRoles: OrgMemberRoles;
    onCreateGroup: () => void;
    /**
     * The viewer may change this account. The panel withholds it only for a
     * platform admin's account shown to a viewer who is not one; without it
     * the row is read-only, as the server refuses every write on it.
     */
    manageable: boolean;
}

function MemberAvatar({ member: u }: { member: OrgMember }) {
    if (u.avatarType === 'emoji' && u.avatar) {
        return (
            <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--ui-bg-subtle)] text-lg">
                {u.avatar}
            </div>
        );
    }
    if (((u.avatarType === 'image' || u.avatarType === 'url') && u.avatar)
        || (u.avatar && (u.avatar.startsWith('http') || u.avatar.startsWith('/')))) {
        return <img src={u.avatar.startsWith('/') ? `${API_BASE}${u.avatar}` : u.avatar} alt="" className="size-9 shrink-0 rounded-full object-cover" />;
    }
    return (
        <div className={cx('flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--ui-bg-subtle)] font-semibold text-[var(--ui-text)]', TEXT_MD)} aria-hidden="true">
            {(u.displayName || u.username || '?')[0].toUpperCase()}
        </div>
    );
}

/**
 * AI cost of the member; nothing when they spent nothing. Self-hosted shows the
 * calendar month (the period the monthly AI budget is enforced on), cloud the
 * last 30 days; useOrgDirectory fetches the matching window.
 */
function MemberUsageCost({ usage }: { usage: MemberUsage | undefined }) {
    const { t } = useTranslation();
    const { isSelfHosted } = useDeploymentMode();
    if (!usage || !usage.cost) return null;
    const cost = usage.cost;
    const display = cost >= 100 ? `€${cost.toFixed(0)}` : cost >= 1 ? `€${cost.toFixed(2)}` : `€${cost.toFixed(3)}`;
    const params = { calls: usage.calls.toLocaleString(), cost: `€${cost.toFixed(4)}` };
    return (
        <div
            className="hidden shrink-0 flex-col items-end text-right md:flex"
            title={isSelfHosted
                ? t('admin.org_usage_tooltip_month', '{calls} requests · {cost} this calendar month, the period of the AI budget', params)
                : t('admin.org_usage_tooltip', params)}
        >
            <span className={cx('font-semibold tabular-nums text-[var(--ui-text)]', TEXT_SM)}>{display}</span>
            <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>
                {isSelfHosted ? t('admin.org_usage_cost_month', 'cost · this month') : t('admin.org_usage_cost_30d')}
            </span>
        </div>
    );
}

function PendingActions({ userId, memberRoles }: { userId: string; memberRoles: OrgMemberRoles }) {
    const { t } = useTranslation();
    return (
        <div className="flex items-center gap-1">
            <Button variant="secondary" size="sm" icon={Check} onClick={() => memberRoles.handleApproveUser(userId)} title={t('admin_org.users_approve_title', 'Approve user')}>
                {t('admin.org_approve', 'Approve')}
            </Button>
            <Button variant="ghost" size="sm" icon={X} onClick={() => memberRoles.handleRejectUser(userId)} title={t('admin_org.users_reject_title', 'Reject user')}>
                {t('admin.org_reject', 'Reject')}
            </Button>
        </div>
    );
}

function RoleDropdown({ member: u, memberRoles }: { member: OrgMember; memberRoles: OrgMemberRoles }) {
    const { t } = useTranslation();
    const { editingUserRole, setEditingUserRole, handleUserRoleChange } = memberRoles;
    return (
        <div className="relative">
            {editingUserRole === u.id ? (
                <div className="flex items-center gap-1">
                    <Select
                        defaultValue={u.orgRole || 'user'}
                        onChange={e => handleUserRoleChange(u.id, e.target.value)}
                        aria-label={t('admin_org.users_role', 'Role')}
                        className="h-[var(--ui-height-control-sm)]"
                    >
                        <option value="user">{t('admin_org.users_user', 'User')}</option>
                        {ORG_ROLES.map(r => (
                            <option key={r.id} value={r.id}>{orgRoleLabel(t, r.id)}</option>
                        ))}
                    </Select>
                    <IconButton size="sm" icon={X} onClick={() => setEditingUserRole(null)} label={t('common.cancel', 'Cancel')} />
                </div>
            ) : (
                <IconButton size="sm" icon={Edit2} onClick={() => setEditingUserRole(u.id)} label={t('admin_org.users_change_role', 'Change role')} />
            )}
        </div>
    );
}

/** One member of the Users tab: who, which groups, what they spent, and what can be done. */
export default function OrgMemberRow({ member: u, orgGroups, usage, groupsState, memberRoles, onCreateGroup, manageable }: OrgMemberRowProps) {
    const { t } = useTranslation();
    const uGroups = Array.isArray(u.groups) ? u.groups : [];
    const userOrgGroups = orgGroups.filter(g => uGroups.includes(g.id));
    return (
        <div className="flex items-center gap-4 px-5 py-3 transition-colors hover:bg-[var(--ui-bg-hover)]">
            <MemberAvatar member={u} />
            {/* Info */}
            <div className="flex-1 min-w-0">
                <div className="flex min-w-0 items-center gap-2">
                    <span className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{u.displayName || u.username}</span>
                    {u.status === 'pending' ? (
                        <span className={CHIP_WARNING}>
                            <Clock className="size-3" aria-hidden="true" />
                            {t('admin_org.users_pending', 'Pending')}
                        </span>
                    ) : (
                        <OrgRoleChip role={u.orgRole || u.role} />
                    )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    {u.email && (
                        <span className={cx('flex min-w-0 items-center gap-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                            <Mail className="size-3 shrink-0" aria-hidden="true" />
                            <span className="truncate">{u.email}</span>
                        </span>
                    )}
                    {userOrgGroups.map(g => (
                        <span key={g.id} className={cx('rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] px-1.5 py-0.5 text-[var(--ui-text-muted)]', TEXT_XS)}>
                            {g.name}
                        </span>
                    ))}
                </div>
            </div>
            <MemberUsageCost usage={usage} />
            {manageable && (
                <MemberActions member={u} orgGroups={orgGroups} groupsState={groupsState} memberRoles={memberRoles} onCreateGroup={onCreateGroup} />
            )}
        </div>
    );
}

/** What can be done to a member: approve or reject a pending one, else budget, image limits, role and groups. */
function MemberActions({ member: u, orgGroups, groupsState, memberRoles, onCreateGroup }: Omit<OrgMemberRowProps, 'usage' | 'manageable'>) {
    const { t } = useTranslation();
    const { isSelfHosted } = useDeploymentMode();
    if (u.status === 'pending') return <PendingActions userId={u.id} memberRoles={memberRoles} />;
    return (
        <>
            {isSelfHosted && (
                <BudgetEditor
                    value={u.monthlyCostLimit}
                    label={t('admin_org.user_modal_cost_limit', 'Monthly AI budget (€)')}
                    suffix="/mo"
                    onSave={v => memberRoles.handleUpdateUserCostLimit(u.id, v)}
                />
            )}
            <MemberImageLimitsPopover member={u} memberRoles={memberRoles} />
            <RoleDropdown member={u} memberRoles={memberRoles} />
            <GroupAssignPopover
                userId={u.id}
                userGroups={Array.isArray(u.groups) ? u.groups : []}
                orgGroups={orgGroups}
                groupsState={groupsState}
                onCreateGroup={onCreateGroup}
            />
        </>
    );
}
