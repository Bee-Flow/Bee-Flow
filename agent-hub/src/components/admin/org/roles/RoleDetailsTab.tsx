import { Copy, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { RoleWriteError, type OrgRoleRow, type useOrgRoleWrites } from '@/api/queries/orgRoles';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { FIELD, TextField } from '@/ui/fields';
import { roleErrorText } from './roleErrors';
import { roleDescription, roleName } from './roleModel';
import RoleInUseDialog, { type InUseDetails } from './RoleInUseDialog';

interface RoleDetailsTabProps {
    role: OrgRoleRow;
    canEdit: boolean;
    writes: ReturnType<typeof useOrgRoleWrites>;
    onDuplicate: () => void;
    onDeleted: () => void;
    onShowAssigned: () => void;
}

interface RoleFieldsProps { role: OrgRoleRow; editable: boolean; label: string; description: string; onLabel: (v: string) => void; onDescription: (v: string) => void }

/** Name and description: inputs for a custom role the viewer may edit, plain text otherwise. */
function RoleFields({ role, editable, label, description, onLabel, onDescription }: RoleFieldsProps) {
    const { t } = useTranslation();
    return (
        <>
            <label className="flex flex-col gap-1">
                <span className={cx('font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('admin_people.roles_field_name', 'Name')}</span>
                {editable
                    ? <TextField value={label} maxLength={100} onChange={(e) => onLabel(e.target.value)} />
                    : <span className={cx('text-[var(--ui-text)]', TEXT_MD)}>{roleName(t, role)}</span>}
            </label>
            <label className="flex flex-col gap-1">
                <span className={cx('font-medium text-[var(--ui-text)]', TEXT_SM)}>{t('admin_people.roles_field_description', 'Description')}</span>
                {editable
                    ? <textarea className={cx(FIELD, 'h-auto min-h-20 py-2')} value={description} maxLength={1000} onChange={(e) => onDescription(e.target.value)} />
                    : <span className={cx('text-[var(--ui-text-muted)]', TEXT_MD)}>{roleDescription(role) || '-'}</span>}
            </label>
        </>
    );
}

/** The Details tab: name and description (editable for a custom role), duplicate, and delete. */
export default function RoleDetailsTab({ role, canEdit, writes, onDuplicate, onDeleted, onShowAssigned }: RoleDetailsTabProps) {
    const { t } = useTranslation();
    const [label, setLabel] = useState(role.label ?? '');
    const [description, setDescription] = useState(role.description ?? '');
    const [error, setError] = useState('');
    const [confirming, setConfirming] = useState(false);
    const [inUse, setInUse] = useState<InUseDetails | null>(null);
    const editable = role.custom && canEdit;
    const changed = label !== (role.label ?? '') || description !== (role.description ?? '');

    const save = async () => {
        setError('');
        try {
            await writes.updateRole.mutateAsync({ roleId: role.id, label: label.trim(), description });
        } catch (err) {
            setError(roleErrorText(t, err));
        }
    };
    const remove = async () => {
        setError('');
        try {
            await writes.deleteRole.mutateAsync({ roleId: role.id });
            setConfirming(false);
            onDeleted();
        } catch (err) {
            setConfirming(false);
            if (err instanceof RoleWriteError && err.code === 'role_in_use') setInUse((err.details ?? {}) as InUseDetails);
            else setError(roleErrorText(t, err));
        }
    };

    return (
        <div className="flex flex-col gap-4">
            <RoleFields role={role} editable={editable} label={label} description={description} onLabel={setLabel} onDescription={setDescription} />
            {!role.custom && (
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_people.roles_builtin_note', 'A built-in role cannot be renamed or deleted. Duplicate it to start from its permissions.')}
                </p>
            )}
            {error && <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>}
            <div className="flex flex-wrap gap-2">
                {editable && changed && (
                    <Button variant="primary" onClick={save} busy={writes.updateRole.isPending} disabled={!label.trim()}>
                        {t('admin_people.roles_save_details', 'Save changes')}
                    </Button>
                )}
                {canEdit && (
                    <Button icon={Copy} onClick={onDuplicate}>{t('admin_people.roles_duplicate', 'Duplicate as new role')}</Button>
                )}
                {editable && (
                    <Button variant="danger" icon={Trash2} onClick={() => setConfirming(true)}>{t('admin_people.roles_delete', 'Delete role')}</Button>
                )}
            </div>
            <Dialog
                open={confirming}
                onClose={() => setConfirming(false)}
                title={t('admin_people.roles_delete_title', 'Delete this role?')}
                description={t('admin_people.roles_delete_desc', 'The role is removed. This cannot be undone.')}
                primary={{ label: t('admin_people.roles_delete', 'Delete role'), onClick: remove, busy: writes.deleteRole.isPending, tone: 'danger' }}
            />
            {inUse && <RoleInUseDialog details={inUse} onClose={() => setInUse(null)} onShowAssigned={() => { setInUse(null); onShowAssigned(); }} />}
        </div>
    );
}
