import { useState } from 'react';
import type { NamedRef, OrgRoleAssignments } from '@/api/queries/orgRoles';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { SearchField } from '@/ui/fields';
import { useRoleSubjects, type RoleSubject } from './useRoleSubjects';

type Holders = OrgRoleAssignments['byRole'][string];

interface AssignPickerProps {
    roleId: string;
    orgId: string | null;
    holders: Holders;
    busy: boolean;
    onPick: (subject: { kind: 'user' | 'group'; id: string }) => void;
    onClose: () => void;
}

const idsOf = (list: NamedRef[]) => new Set(list.map((s) => s.id));

/** One search over the people and the groups of the organisation; a click hands the role out as an additional role. */
export default function AssignPicker({ roleId, orgId, holders, busy, onPick, onClose }: AssignPickerProps) {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const { users, groups, loading } = useRoleSubjects(orgId, true);
    const taken = { user: new Set([...idsOf(holders.mainUsers), ...idsOf(holders.extraUsers)]), group: new Set([...idsOf(holders.mainGroups), ...idsOf(holders.extraGroups)]) };
    const needle = search.trim().toLowerCase();
    const matches = (s: RoleSubject) => !needle || `${s.name} ${s.detail ?? ''}`.toLowerCase().includes(needle);
    const results: Array<RoleSubject & { kind: 'user' | 'group' }> = [
        ...users.filter((u) => !taken.user.has(u.id) && matches(u)).map((u) => ({ ...u, kind: 'user' as const })),
        ...groups.filter((g) => !taken.group.has(g.id) && matches(g)).map((g) => ({ ...g, kind: 'group' as const })),
    ].slice(0, 50);
    return (
        <div className="flex flex-col gap-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-3" data-role={roleId}>
            <SearchField value={search} onChange={setSearch} label={t('admin_people.roles_search_subjects', 'Search people and groups')} />
            <ul className="m-0 flex max-h-64 list-none flex-col overflow-y-auto p-0">
                {results.map((r) => (
                    <li key={`${r.kind}-${r.id}`}>
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => onPick({ kind: r.kind, id: r.id })}
                            className={cx('flex w-full items-center gap-2 rounded-[var(--ui-radius-sm)] px-2 py-2 text-left hover:bg-[var(--ui-bg-hover)] disabled:opacity-50', TEXT_MD)}
                        >
                            <span className="min-w-0 flex-1 truncate">{r.name}</span>
                            <span className={cx('shrink-0 text-[var(--ui-text-subtle)]', TEXT_SM)}>
                                {r.kind === 'user' ? (r.detail ?? t('admin_people.roles_kind_person', 'Person')) : t('admin_people.roles_kind_group', 'Group')}
                            </span>
                        </button>
                    </li>
                ))}
            </ul>
            {!loading && results.length === 0 && (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_people.roles_no_subjects', 'Nobody left to add.')}</p>
            )}
            <div className="flex justify-end">
                <Button variant="ghost" size="sm" onClick={onClose}>{t('admin_people.roles_done', 'Done')}</Button>
            </div>
        </div>
    );
}
