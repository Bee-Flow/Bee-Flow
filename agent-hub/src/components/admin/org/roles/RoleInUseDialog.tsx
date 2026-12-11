import { useTranslation } from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import { cx, TEXT_SM } from '@/ui/cx';
import type { NamedRef, RoleCounts } from '@/api/queries/orgRoles';
import { nOf } from '@/utils/plural';

/** What the server answers when a role is deleted while somebody still holds it. */
export interface InUseDetails { counts?: Partial<RoleCounts>; users?: NamedRef[]; groups?: NamedRef[] }

/** Delete is blocked: who still has the role, and the way to take it away from them. */
export default function RoleInUseDialog({ details, onClose, onShowAssigned }: { details: InUseDetails; onClose: () => void; onShowAssigned: () => void }) {
    const { t } = useTranslation();
    const counts = details.counts ?? {};
    const people = (counts.mainUsers ?? 0) + (counts.extraUsers ?? 0);
    const groups = (counts.mainGroups ?? 0) + (counts.extraGroups ?? 0);
    const names = [...(details.users ?? []), ...(details.groups ?? [])];
    const more = Math.max(0, people + groups - names.length);
    return (
        <Dialog
            open
            onClose={onClose}
            title={t('admin_people.roles_in_use_title', 'This role is still in use')}
            description={t('admin_people.roles_in_use_desc', 'Take the role away from everyone who has it, then delete it.')}
            cancelLabel={t('admin_people.roles_in_use_close', 'Close')}
            primary={{ label: t('admin_people.roles_in_use_show', 'Show who has it'), onClick: onShowAssigned }}
        >
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {names.map((n) => <li key={n.id}>{n.name}</li>)}
            </ul>
            {more > 0 && (
                <p className={cx('m-0 mt-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_people.roles_in_use_more', 'And {count} more.', { count: more })}
                </p>
            )}
            {(counts.invitations ?? 0) > 0 && (
                <p className={cx('m-0 mt-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {nOf(t, 'admin_people.roles_in_use_invites', counts.invitations, '{count} pending invitation uses it.', '{count} pending invitations use it.')}
                </p>
            )}
        </Dialog>
    );
}
