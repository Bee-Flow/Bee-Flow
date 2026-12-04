import type { Dispatch, SetStateAction } from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';
import { Checkbox, Select, TextField } from '@/ui/fields';
import { FIELD_HINT, FIELD_LABEL, LabelledField } from './UserModalParts';
import GroupAllowedTiers from '../orgUsers/GroupAllowedTiers';
import ImageLimitsField from '../imageLimits/ImageLimitsField';
import { GroupRoleSelect } from '../orgUsers/GroupSettings';
import type { CustomTierMeta } from '../useOrgDirectory';
import type { AdminCurrentUser, AdminOrganization, AdminPermission, AdminRole, GroupFormData } from './types';

const ALLOWED_AGENT_TYPES = [
    { id: 'chat', name: 'Chat Agents' },
];

export interface GroupModalProps {
    open: boolean;
    onClose: () => void;
    showEditGroup: boolean;
    groupData: GroupFormData;
    setGroupData: Dispatch<SetStateAction<GroupFormData>>;
    organizations: AdminOrganization[];
    permissions: AdminPermission[];
    roles: AdminRole[];
    isFullAdmin: boolean | undefined;
    currentUser?: AdminCurrentUser | null;
    /** Self-hosted server: the per-member AI budget field is shown. */
    isSelfHosted?: boolean;
    /** The custom tiers next to the four standard ones in the Allowed-tiers editor. */
    customTiersMeta?: CustomTierMeta[];
    onSubmitAdd: () => void;
    onSubmitUpdate: () => void;
    t: TranslateFn;
}

/** A large form (permissions, roles, limits, tiers): stays the shared Modal (the kit's Dialog is for one short decision). */
export default function GroupModal({
    open, onClose, showEditGroup, groupData, setGroupData, organizations, permissions, roles, isFullAdmin, currentUser, isSelfHosted = false, customTiersMeta = [], onSubmitAdd, onSubmitUpdate, t,
}: GroupModalProps) {
    return (
        <Modal
            open={open}
            onClose={onClose}
            title={showEditGroup ? t('admin.sec_group_edit_title', 'Edit group') : t('admin.sec_group_add_title', 'Add new group')}
            size="md"
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>
                        {t('admin.sec_cancel', 'Cancel')}
                    </Button>
                    <Button variant="primary" onClick={showEditGroup ? onSubmitUpdate : onSubmitAdd}>
                        {showEditGroup ? t('admin.sec_save', 'Save') : t('admin.sec_group_add_submit', 'Add group')}
                    </Button>
                </>
            }
        >
            <div className="space-y-4">
                {!showEditGroup && <LabelledField label={t('admin_org.group_modal_name', 'Group Name')}>{id => <TextField id={id} type="text" value={groupData.name} onChange={e => setGroupData(p => ({ ...p, name: e.target.value }))} className="w-full" placeholder={t('admin_org.group_modal_name_ph', 'Editors')} />}</LabelledField>}

                <LabelledField label={t('admin_org.group_modal_organization', 'Organisation')}>{id => (
                    <Select
                        id={id}
                        value={groupData.organizationId || ''}
                        onChange={e => setGroupData(p => ({ ...p, organizationId: e.target.value || '' }))}
                        wrapperClassName="w-full"
                    >
                        <option value="">{t('admin_org.group_modal_none_global', 'None (Global Group)')}</option>
                        {organizations.map(org => (
                            <option key={org.id} value={org.id}>{org.name}</option>
                        ))}
                    </Select>
                )}</LabelledField>

                <LabelledField label={t('admin_org.group_modal_description', 'Description')}>{id => <TextField id={id} type="text" value={groupData.description} onChange={e => setGroupData(p => ({ ...p, description: e.target.value }))} className="w-full" placeholder={t('admin_org.group_modal_desc_ph', 'Can edit agents')} />}</LabelledField>
                {showEditGroup && <GroupInheritanceFields groupData={groupData} setGroupData={setGroupData} customTiersMeta={customTiersMeta} />}
                <GroupLimitFields groupData={groupData} setGroupData={setGroupData} isSelfHosted={isSelfHosted} t={t} />
                <div><span className={cx(FIELD_LABEL, 'mb-2')}>{t('admin_org.group_modal_permissions', 'Permissions')}</span>
                    <div className="grid max-h-40 grid-cols-2 gap-2 overflow-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-2">
                        {permissions.filter(p => isFullAdmin || (currentUser?.permissions || []).includes(p.id)).map(p => (
                            <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-sm)] p-1 hover:bg-[var(--ui-bg-hover)]">
                                <Checkbox checked={groupData.permissions.includes(p.id)} onChange={e => setGroupData(prev => ({ ...prev, permissions: e.target.checked ? [...prev.permissions, p.id] : prev.permissions.filter(x => x !== p.id) }))} />
                                <span className={cx('text-[var(--ui-text)]', TEXT_MD)}>{p.name}</span>
                            </label>
                        ))}
                    </div>
                </div>
                <div><span className={cx(FIELD_LABEL, 'mb-2')}>{t('admin_org.group_modal_roles', 'Assigned Roles')}</span>
                    <div className="grid max-h-40 grid-cols-2 gap-2 overflow-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-2">
                        {roles.filter(r => isFullAdmin || (r.permissions || []).every(rp => (currentUser?.permissions || []).includes(rp))).map(r => (
                            <label key={r.id} className="flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-sm)] p-1 hover:bg-[var(--ui-bg-hover)]">
                                <Checkbox checked={groupData.roles?.includes(r.id)} onChange={e => setGroupData(prev => ({ ...prev, roles: e.target.checked ? [...(prev.roles || []), r.id] : (prev.roles || []).filter(x => x !== r.id) }))} />
                                <span className={cx('text-[var(--ui-text)]', TEXT_MD)}>{r.name}</span>
                            </label>
                        ))}
                    </div>
                </div>
                <div><span className={cx(FIELD_LABEL, 'mb-1')}>{t('admin_org.group_modal_agent_types', 'Allowed Agent Types')}</span>
                    <p className={cx(FIELD_HINT, 'mb-2 mt-0')}>{t('admin_org.group_modal_agent_types_hint', 'Leave all unchecked to allow all types')}</p>
                    <div className="grid max-h-40 grid-cols-2 gap-2 overflow-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-2">
                        {ALLOWED_AGENT_TYPES.map(type => (
                            <label key={type.id} className="flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-sm)] p-1 hover:bg-[var(--ui-bg-hover)]">
                                <Checkbox checked={(groupData.allowedAgentTypes || []).includes(type.id)} onChange={e => setGroupData(prev => ({ ...prev, allowedAgentTypes: e.target.checked ? [...(prev.allowedAgentTypes || []), type.id] : (prev.allowedAgentTypes || []).filter(x => x !== type.id) }))} />
                                <span className={cx('text-[var(--ui-text)]', TEXT_MD)}>{type.name}</span>
                            </label>
                        ))}
                    </div>
                </div>
            </div>
        </Modal>
    );
}

/** What each member gets for themselves: the AI budget (self-hosted only) and the image limits (every deployment). */
function GroupLimitFields({ groupData, setGroupData, isSelfHosted, t }: {
    groupData: GroupFormData;
    setGroupData: Dispatch<SetStateAction<GroupFormData>>;
    isSelfHosted: boolean;
    t: TranslateFn;
}) {
    return (
        <>
            {isSelfHosted && <GroupCostLimitField value={groupData.perUserCostLimit} onChange={v => setGroupData(p => ({ ...p, perUserCostLimit: v }))} t={t} />}
            <ImageLimitsField
                value={groupData.perUserImageLimits}
                onChange={v => setGroupData(p => ({ ...p, perUserImageLimits: v }))}
                label={t('image_limits.group_label', 'Image limits per member')}
                hint={t('image_limits.group_hint', "Each member gets these limits for themselves. A member's own limit comes first; with several groups the most generous one applies. An empty window uses the organisation's default.")}
            />
        </>
    );
}

/** Self-hosted only: the AI budget EVERY member of the group gets for themselves. */
function GroupCostLimitField({ value, onChange, t }: { value: string; onChange: (value: string) => void; t: TranslateFn }) {
    return (
        <div>
            <label htmlFor="group-per-user-cost-limit" className={FIELD_LABEL}>{t('admin_org.group_modal_cost_limit', 'AI budget per member per month (€)')}</label>
            <TextField
                id="group-per-user-cost-limit"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={value}
                onChange={e => onChange(e.target.value)}
                className="w-full"
                placeholder={t('admin_org.cost_limit_placeholder', 'No limit')}
            />
            <p className={FIELD_HINT}>{t('admin_org.group_modal_cost_limit_hint', "Every member of this group gets this amount for themselves; it is not shared between them. A member's own budget takes precedence. Leave empty for no limit.")}</p>
        </div>
    );
}

/** Edit only: the organisation role the members inherit and the tiers they may use. */
function GroupInheritanceFields({ groupData, setGroupData, customTiersMeta }: {
    groupData: GroupFormData;
    setGroupData: Dispatch<SetStateAction<GroupFormData>>;
    customTiersMeta: CustomTierMeta[];
}) {
    return (
        <>
            <GroupRoleSelect
                group={{ id: groupData.id, orgRole: groupData.orgRole }}
                onChange={(_id, role) => setGroupData(p => ({ ...p, orgRole: role }))}
            />
            <GroupAllowedTiers
                group={{ id: groupData.id, allowedTiers: groupData.allowedTiers }}
                customTiersMeta={customTiersMeta}
                onChange={(_id, tiers) => setGroupData(p => ({ ...p, allowedTiers: tiers }))}
            />
        </>
    );
}
