import { AlertCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { OrgRoleRow, OrgRolesCatalog } from '@/api/queries/orgRoles';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { SearchField } from '@/ui/fields';
import PermissionChecklist from './PermissionChecklist';
import { groupOfIds, grantableItems, itemsOfIds, type PermissionItem } from './roleModel';

interface RolePermissionsTabProps {
    role: OrgRoleRow;
    catalog: OrgRolesCatalog;
    /** The ids switched on right now (the draft, or what is saved). */
    selected: readonly string[];
    onToggle: (id: string) => void;
    canEdit: boolean;
    busy: boolean;
    error: string;
}

/** What the permission checklist of a role offers: the rows a person may switch, and the rows that are fixed. */
function useRolePermissionItems(role: OrgRoleRow, catalog: OrgRolesCatalog, canEdit: boolean): { toggleable: PermissionItem[]; fixed: PermissionItem[] } {
    const { t } = useTranslation();
    return useMemo(() => {
        const groupOf = groupOfIds(catalog.customGrantable);
        if (role.custom) {
            const all = grantableItems(t, catalog.customGrantable);
            return canEdit ? { toggleable: all, fixed: [] } : { toggleable: [], fixed: all.filter((i) => role.permissions.includes(i.id)) };
        }
        if (!canEdit) return { toggleable: [], fixed: itemsOfIds(t, role.permissions, groupOf) };
        const editable = new Set(catalog.editablePermissions);
        return {
            toggleable: itemsOfIds(t, catalog.editablePermissions, groupOf),
            fixed: itemsOfIds(t, role.permissions.filter((id) => !editable.has(id)), groupOf),
        };
    }, [role, catalog, canEdit, t]);
}

/** The Permissions tab: the list per category, a search, and (for a built-in role) what is always included. */
export default function RolePermissionsTab({ role, catalog, selected, onToggle, canEdit, busy, error }: RolePermissionsTabProps) {
    const { t } = useTranslation();
    const [search, setSearch] = useState('');
    const { toggleable, fixed } = useRolePermissionItems(role, catalog, canEdit);
    const selectedSet = useMemo(() => new Set(selected), [selected]);
    const fixedSet = useMemo(() => new Set(fixed.map((i) => i.id)), [fixed]);
    return (
        <div className="flex flex-col gap-5">
            <SearchField value={search} onChange={setSearch} label={t('admin_people.roles_search_permissions', 'Search permissions')} />
            {toggleable.length > 0 && (
                <PermissionChecklist items={toggleable} selected={selectedSet} onToggle={onToggle} disabled={busy} search={search} />
            )}
            {fixed.length > 0 && (
                <div>
                    <h3 className={cx('m-0 mb-1 font-semibold text-[var(--ui-text)]', TEXT_SM)}>
                        {role.custom || !canEdit
                            ? t('admin_people.roles_permissions_title', 'What this role allows')
                            : t('admin_people.roles_always_included', 'Always included with this role')}
                    </h3>
                    <PermissionChecklist items={fixed} selected={fixedSet} fixed search={search} />
                </div>
            )}
            {error && (
                <p role="alert" className={cx('m-0 flex items-start gap-2 text-[var(--ui-danger)]', TEXT_SM)}>
                    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                </p>
            )}
        </div>
    );
}
