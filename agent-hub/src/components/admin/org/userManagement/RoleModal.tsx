import type { Dispatch, SetStateAction } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Checkbox, TextField } from '@/ui/fields';
import type { AdminPermission, RoleFormData } from './types';
import { FIELD_LABEL, LabelledField } from './UserModalParts';

const PERMISSION_GROUPS = [
    { key: 'pages', labelKey: 'admin_org.role_modal_group_pages', label: '📄 Pages' },
    { key: 'admin', labelKey: 'admin_org.role_modal_group_admin', label: '🛡️ Admin Pages' },
    { key: 'actions', labelKey: 'admin_org.role_modal_group_actions', label: '⚡ Actions' },
    { key: 'super', labelKey: 'admin_org.role_modal_group_super', label: '🔑 Super' },
];

export interface RoleModalProps {
    open: boolean;
    onClose: () => void;
    showEditRole: boolean;
    roleData: RoleFormData;
    setRoleData: Dispatch<SetStateAction<RoleFormData>>;
    permissions: AdminPermission[];
    onSubmitAdd: () => void;
    onSubmitUpdate: () => void;
    t: TranslateFn;
}

/** A large form with a scrolling permission list: stays the shared Modal (the kit's Dialog is for one short decision). */
export default function RoleModal({ open, onClose, showEditRole, roleData, setRoleData, permissions, onSubmitAdd, onSubmitUpdate, t }: RoleModalProps) {
    return (
        <Modal
            open={open}
            onClose={onClose}
            title={showEditRole ? t('admin.sec_role_edit_title', 'Edit role') : t('admin.sec_role_add_title', 'Add new role')}
            size="lg"
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t('admin.sec_cancel', 'Cancel')}
                    </Button>
                    <Button variant="primary" onClick={showEditRole ? onSubmitUpdate : onSubmitAdd}>
                        {showEditRole ? t('admin.sec_save', 'Save') : t('admin.sec_role_add_submit', 'Add role')}
                    </Button>
                </>
            }
        >
            <div className="space-y-4">
                {!showEditRole && <LabelledField label={t('admin_org.role_modal_name', 'Role Name')}>{id => <TextField id={id} type="text" value={roleData.name} onChange={e => setRoleData(p => ({ ...p, name: e.target.value }))} className="w-full" placeholder={t('admin_org.role_modal_name_ph', 'Editor')} />}</LabelledField>}
                <LabelledField label={t('admin_org.role_modal_description', 'Description')}>{id => <TextField id={id} type="text" value={roleData.description} onChange={e => setRoleData(p => ({ ...p, description: e.target.value }))} className="w-full" placeholder={t('admin_org.role_modal_desc_ph', 'Can edit content')} />}</LabelledField>
                <div><span className={cx(FIELD_LABEL, 'mb-2')}>{t('admin_org.role_modal_permissions', 'Permissions')}</span>
                    <div className="max-h-60 space-y-3 overflow-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3">
                        {/* Group permissions by their group field */}
                        {PERMISSION_GROUPS.map(group => {
                            const groupPerms = permissions.filter(p => p.group === group.key);
                            if (groupPerms.length === 0) return null;
                            return (
                                <div key={group.key}>
                                    <div className={cx('mb-1.5 px-1 font-medium text-[var(--ui-text-subtle)]', TEXT_XS)}>{t(group.labelKey, group.label)}</div>
                                    <div className="space-y-0.5">
                                        {groupPerms.map(p => (
                                            <label key={p.id} className="flex cursor-pointer items-center gap-2.5 rounded-[var(--ui-radius-sm)] px-2 py-1.5 transition-colors hover:bg-[var(--ui-bg-hover)]">
                                                <Checkbox checked={roleData.permissions.includes(p.id)} onChange={e => setRoleData(prev => ({ ...prev, permissions: e.target.checked ? [...prev.permissions, p.id] : prev.permissions.filter(x => x !== p.id) }))} />
                                                <span className="min-w-0 flex-1">
                                                    <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{p.name}</span>
                                                    <span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>{p.description}</span>
                                                </span>
                                            </label>
                                        ))}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
        </Modal>
    );
}
