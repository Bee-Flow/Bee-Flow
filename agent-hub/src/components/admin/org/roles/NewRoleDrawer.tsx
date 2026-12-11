import { useMemo, useState } from 'react';
import type { OrgRoleRow, OrgRolesCatalog, useOrgRoleWrites } from '@/api/queries/orgRoles';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { cx, TEXT_SM } from '@/ui/cx';
import { FIELD, SearchField, Select, TextField } from '@/ui/fields';
import PermissionChecklist from './PermissionChecklist';
import { roleErrorText } from './roleErrors';
import { grantableItems, roleName, sortedRoles } from './roleModel';

interface NewRoleDrawerProps {
    catalog: OrgRolesCatalog;
    writes: ReturnType<typeof useOrgRoleWrites>;
    /** A role to start from (Duplicate as new role). */
    startFrom?: string;
    onClose: () => void;
    onCreated: (roleId: string) => void;
}

/** The permissions of `role` that a custom role may hold. */
const copiedPermissions = (role: OrgRoleRow | undefined, catalog: OrgRolesCatalog): string[] => {
    const grantable = new Set(catalog.customGrantable.map((p) => p.id));
    return (role?.permissions ?? []).filter((id) => grantable.has(id));
};

/** The New role drawer: name, description, an optional role to start from, and the permissions. */
export default function NewRoleDrawer({ catalog, writes, startFrom = '', onClose, onCreated }: NewRoleDrawerProps) {
    const { t } = useTranslation();
    const byId = useMemo(() => new Map(catalog.roles.map((r) => [r.id, r])), [catalog.roles]);
    const [label, setLabel] = useState('');
    const [description, setDescription] = useState('');
    const [copyOf, setCopyOf] = useState(startFrom);
    const [chosen, setChosen] = useState<string[]>(() => copiedPermissions(byId.get(startFrom), catalog));
    const [search, setSearch] = useState('');
    const [error, setError] = useState('');
    const items = useMemo(() => grantableItems(t, catalog.customGrantable), [t, catalog.customGrantable]);

    const startFromRole = (id: string) => {
        setCopyOf(id);
        setChosen(copiedPermissions(byId.get(id), catalog));
    };
    const toggle = (id: string) => {
        setChosen((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
    };
    const create = async () => {
        setError('');
        try {
            const role = await writes.createRole.mutateAsync({
                label: label.trim(),
                ...(description.trim() ? { description: description.trim() } : {}),
                ...(copyOf ? { copyOf } : {}),
                permissions: chosen, // exactly what the checklist showed, also for a copy left as it is
            });
            onCreated(role.id);
        } catch (err) {
            setError(roleErrorText(t, err));
        }
    };

    return (
        <Drawer
            open
            onClose={onClose}
            size="wide"
            title={t('admin_people.roles_new_title', 'New role')}
            footer={(
                <>
                    <Button variant="ghost" onClick={onClose} disabled={writes.createRole.isPending}>{t('admin_people.roles_cancel', 'Cancel')}</Button>
                    <Button variant="primary" onClick={create} busy={writes.createRole.isPending} disabled={!label.trim()}>
                        {t('admin_people.roles_create', 'Create role')}
                    </Button>
                </>
            )}
        >
            <div className="flex flex-col gap-4">
                <label className="flex flex-col gap-1">
                    <span className={cx('font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('admin_people.roles_field_name', 'Name')}</span>
                    <TextField value={label} maxLength={100} onChange={(e) => setLabel(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1">
                    <span className={cx('font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('admin_people.roles_field_description', 'Description')}</span>
                    <textarea className={cx(FIELD, 'h-auto min-h-20 py-2')} value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1">
                    <span className={cx('font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('admin_people.roles_start_from', 'Start from')}</span>
                    <Select value={copyOf} onChange={(e) => startFromRole(e.target.value)} wrapperClassName="w-full">
                        <option value="">{t('admin_people.roles_start_empty', 'An empty role')}</option>
                        {sortedRoles(t, catalog.roles).map((r) => <option key={r.id} value={r.id}>{roleName(t, r)}</option>)}
                    </Select>
                </label>
                <SearchField value={search} onChange={setSearch} label={t('admin_people.roles_search_permissions', 'Search permissions')} />
                <PermissionChecklist items={items} selected={new Set(chosen)} onToggle={toggle} search={search} disabled={writes.createRole.isPending} />
                {error && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>}
            </div>
        </Drawer>
    );
}
