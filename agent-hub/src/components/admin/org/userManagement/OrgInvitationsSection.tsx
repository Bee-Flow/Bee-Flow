import { useTranslation } from '@/hooks/useTranslation';
import InviteForm from '../orgUsers/InviteForm';
import PendingInvitations from '../orgUsers/PendingInvitations';
import useOrgInvitations from '../useOrgInvitations';
import { cx, TEXT_MD } from '@/ui/cx';

/** Invite someone who has no account yet, and the invitations still waiting for an answer. */
export default function OrgInvitationsSection() {
    const { t } = useTranslation();
    const invites = useOrgInvitations();
    const pending = invites.invitations.filter(i => i.status === 'pending');
    return (
        <section className={cx('rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]', TEXT_MD)}>
            <div className="px-5 pt-4">
                <h2 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('admin.org_invite_user', 'Invite User')}</h2>
            </div>
            <InviteForm {...invites} />
            {pending.length > 0 && <PendingInvitations pending={pending} onRevoke={invites.handleRevokeInvite} />}
        </section>
    );
}
