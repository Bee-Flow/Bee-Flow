import { Plus, UserPlus, Users, X } from 'lucide-react';
import { useState } from 'react';
import type { NamedRef, OrgRoleAssignments, OrgRoleRow } from '@/api/queries/orgRoles';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Tag } from '@/ui/Tag';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import AssignPicker from './AssignPicker';
import { MAIN_ONLY_ROLE } from './roleModel';

type Holders = OrgRoleAssignments['byRole'][string];
const NO_HOLDERS: Holders = { mainUsers: [], mainGroups: [], extraUsers: [], extraGroups: [] };

interface RoleAssignedTabProps {
    role: OrgRoleRow;
    assignments: OrgRoleAssignments;
    orgId: string | null;
    canEdit: boolean;
    busy: boolean;
    error: string;
    onAssign: (subject: { kind: 'user' | 'group'; id: string }) => void;
    onRemove: (subject: { kind: 'user' | 'group'; id: string }) => void;
}

interface RowProps { subject: NamedRef; kind: 'user' | 'group'; main: boolean; canEdit: boolean; busy: boolean; onRemove: RoleAssignedTabProps['onRemove'] }

function HolderRow({ subject, kind, main, canEdit, busy, onRemove }: RowProps) {
    const { t } = useTranslation();
    const Icon = kind === 'user' ? UserPlus : Users;
    return (
        <li className="flex items-center gap-3 py-2">
            <Icon className="size-4 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />
            <span className={cx('min-w-0 flex-1 truncate text-[var(--ui-text)]', TEXT_MD)}>{subject.name}</span>
            {main
                ? <Tag label={t('admin_people.roles_badge_main', 'Main role')} />
                : <Tag label={t('admin_people.roles_badge_extra', 'Additional')} />}
            {!main && canEdit && (
                <IconButton
                    icon={X}
                    size="sm"
                    label={t('admin_people.roles_remove_from', 'Take this role away from {name}', { name: subject.name })}
                    disabled={busy}
                    onClick={() => onRemove({ kind, id: subject.id })}
                />
            )}
        </li>
    );
}

function HolderList({ title, kind, main, extra, canEdit, busy, onRemove }: { title: string; kind: 'user' | 'group'; main: NamedRef[]; extra: NamedRef[]; canEdit: boolean; busy: boolean; onRemove: RowProps['onRemove'] }) {
    const { t } = useTranslation();
    return (
        <section aria-label={title}>
            <h3 className={cx('m-0 mb-1 font-semibold text-[var(--ui-text)]', TEXT_SM)}>{title}</h3>
            {main.length + extra.length === 0 ? (
                <p className={cx('m-0 py-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_people.roles_nobody', 'Nobody yet')}</p>
            ) : (
                <ul className="m-0 flex list-none flex-col divide-y divide-[var(--ui-border)] p-0">
                    {main.map((s) => <HolderRow key={`m-${s.id}`} subject={s} kind={kind} main canEdit={canEdit} busy={busy} onRemove={onRemove} />)}
                    {extra.map((s) => <HolderRow key={`e-${s.id}`} subject={s} kind={kind} main={false} canEdit={canEdit} busy={busy} onRemove={onRemove} />)}
                </ul>
            )}
        </section>
    );
}

/** The Assigned to tab: who holds the role (main or additional), a picker that hands it out as an additional role, and a remove per additional holder. */
export default function RoleAssignedTab({ role, assignments, orgId, canEdit, busy, error, onAssign, onRemove }: RoleAssignedTabProps) {
    const { t } = useTranslation();
    const [picking, setPicking] = useState(false);
    const holders = assignments.byRole[role.id] ?? NO_HOLDERS;
    const mainOnly = role.id === MAIN_ONLY_ROLE;
    return (
        <div className="flex flex-col gap-5">
            {canEdit && (mainOnly ? (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_people.roles_main_only_note', 'Organisation admin is always a main role. Choose it in the person’s editor under Users, or in the group’s editor under Groups.')}
                </p>
            ) : (
                <div>
                    {!picking && (
                        <Button variant="secondary" size="sm" icon={Plus} onClick={() => setPicking(true)}>
                            {t('admin_people.roles_assign', 'Assign')}
                        </Button>
                    )}
                    {picking && (
                        <AssignPicker
                            roleId={role.id}
                            orgId={orgId}
                            holders={holders}
                            busy={busy}
                            onPick={onAssign}
                            onClose={() => setPicking(false)}
                        />
                    )}
                </div>
            ))}
            <HolderList title={t('admin_people.roles_people', 'People')} kind="user" main={holders.mainUsers} extra={holders.extraUsers} canEdit={canEdit} busy={busy} onRemove={onRemove} />
            <HolderList title={t('admin_people.roles_groups', 'Groups')} kind="group" main={holders.mainGroups} extra={holders.extraGroups} canEdit={canEdit} busy={busy} onRemove={onRemove} />
            <p className={cx('m-0 text-[var(--ui-text-subtle)]', TEXT_SM)}>
                {t('admin_people.roles_main_hint', 'A main role is changed in the person’s or group’s editor.')}
            </p>
            {error && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>}
        </div>
    );
}
