import { X, Mail, Clock } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { useAdminOrgScope } from '@/api/adminOrgScope';
import { useOrgRolesCatalog } from '@/api/queries/orgRoles';
import OrgRoleChip from '../people/OrgRoleChip';
import type { Invitation } from '../useOrgInvitations';
import { CHIP_WARNING } from '@/components/shared/adminUi';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

interface PendingInvitationsProps {
    /** Already filtered to the pending ones; the caller renders nothing when empty. */
    pending: Invitation[];
    onRevoke: (invitationId: string) => void;
}

export default function PendingInvitations({ pending, onRevoke }: PendingInvitationsProps) {
    const { t } = useTranslation();
    // A custom role is shown by its name, read only when an invitation carries one.
    const { catalog } = useOrgRolesCatalog(useAdminOrgScope(), pending.some((inv) => String(inv.role || '').startsWith('role_')));
    const labelOf = (role: string) => catalog.roles.find((r) => r.id === role)?.label;
    return (
        <div className="border-t border-[var(--ui-border)]">
            <div className="px-5 pb-1 pt-4">
                <h4 className={cx('m-0 font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>{t('admin_org.users_pending_invitations', 'Pending Invitations')}</h4>
            </div>
            <div className="divide-y divide-[var(--ui-border)]">
                {pending.map(inv => (
                    <div key={inv.id} className="flex items-center gap-4 px-5 py-2.5">
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--ui-bg-subtle)]">
                            <Mail className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-2">
                                <span className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)} title={inv.email}>{inv.email}</span>
                                <span className={CHIP_WARNING}>
                                    <Clock className="size-3" aria-hidden="true" />
                                    {t('admin_org.users_invited', 'Invited')}
                                </span>
                                {inv.role && inv.role !== 'user' && <OrgRoleChip role={inv.role} label={labelOf(inv.role)} />}
                            </div>
                            <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {t('admin_org.users_invited_by', 'Invited by {name} · Expires {date}', { name: inv.inviterName || t('admin_org.users_unknown', 'Unknown'), date: new Date(inv.expires_at as string).toLocaleDateString() })}
                            </div>
                        </div>
                        <IconButton
                            size="sm"
                            icon={X}
                            onClick={() => onRevoke(inv.id)}
                            label={t('admin_org.users_revoke_invite', 'Revoke invitation')}
                        />
                    </div>
                ))}
            </div>
        </div>
    );
}
