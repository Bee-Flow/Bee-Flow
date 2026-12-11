import { ChevronRight, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { OrgRolesCatalog } from '@/api/queries/orgRoles';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Tag } from '@/ui/Tag';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { SearchField } from '@/ui/fields';
import type { RoleTab } from './RoleDrawer';
import { accessSummary, groupOfIds, holders, roleDescription, roleName, sortedRoles, whoText } from './roleModel';

interface RolesOverviewProps {
    catalog: OrgRolesCatalog;
    canEdit: boolean;
    onOpen: (roleId: string, tab: RoleTab) => void;
    onNew: () => void;
}

/** Every role of the organisation: its name, who has it and what it gives access to; a search and (for who may edit) New role. */
export default function RolesOverview({ catalog, canEdit, onOpen, onNew }: RolesOverviewProps) {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const groupOf = useMemo(() => groupOfIds(catalog.customGrantable), [catalog.customGrantable]);
    const needle = search.trim().toLowerCase();
    const roles = sortedRoles(t, catalog.roles).filter((r) => !needle || `${roleName(t, r)} ${roleDescription(r)}`.toLowerCase().includes(needle));
    return (
        <div className="flex flex-col gap-4">
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                {t('admin_people.roles_explainer', 'A person’s access is their main role, plus any additional roles, plus the roles of their groups.')}
            </p>
            <div className="flex flex-wrap items-center gap-2">
                <SearchField value={search} onChange={setSearch} label={t('admin_people.roles_search', 'Search roles')} wrapperClassName="min-w-48 flex-1" />
                {canEdit && <Button variant="primary" icon={Plus} onClick={onNew}>{t('admin_people.roles_new', 'New role')}</Button>}
            </div>
            {roles.length === 0 ? (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_people.roles_no_roles', 'No role matches your search.')}</p>
            ) : (
                <ul className="m-0 flex list-none flex-col divide-y divide-[var(--ui-border)] overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-0">
                    {roles.map((role) => {
                        const name = roleName(t, role);
                        const held = holders(role.counts);
                        return (
                            <li key={role.id} className="flex items-stretch" data-testid={`role-row-${role.id}`}>
                                <button
                                    type="button"
                                    onClick={() => onOpen(role.id, 'permissions')}
                                    aria-label={t('admin_people.roles_open', 'Open {name}', { name })}
                                    className={cx('flex min-w-0 flex-1 items-start gap-3 px-5 py-4 text-left transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING_INSET)}
                                >
                                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                                        <span className="flex flex-wrap items-center gap-2">
                                            <span className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{name}</span>
                                            <Tag label={role.custom ? t('admin_people.roles_tag_custom', 'Custom') : t('admin_people.roles_tag_builtin', 'Built-in')} />
                                        </span>
                                        {roleDescription(role) && <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{roleDescription(role)}</span>}
                                        <span className={cx('text-[var(--ui-text-subtle)]', TEXT_SM)}>{accessSummary(t, role, groupOf)}</span>
                                    </span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => onOpen(role.id, 'assigned')}
                                    aria-label={t('admin_people.roles_who_open', 'Who has {name}', { name })}
                                    className={cx('flex w-44 shrink-0 items-center justify-end gap-1 px-4 text-right transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING_INSET, TEXT_SM, held.people + held.groups > 0 ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-subtle)]')}
                                >
                                    {whoText(t, role.counts)}
                                    <ChevronRight className="size-4 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
