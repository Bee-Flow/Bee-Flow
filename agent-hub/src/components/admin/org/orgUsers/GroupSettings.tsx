import { Check, X } from 'lucide-react';
import GroupAllowedTiers, { SETTING_LABEL } from './GroupAllowedTiers';
import BudgetEditor from './BudgetEditor';
import ImageLimitsEditor from '../imageLimits/ImageLimitsEditor';
import { ORG_ROLES } from '@/config/orgRoles';
import { useTranslation } from '@/hooks/useTranslation';
import { useDeploymentMode } from '@/hooks/useDeploymentMode';
import type { CustomTierMeta, OrgGroupRow } from '../useOrgDirectory';
import type { OrgGroups } from '../useOrgGroups';
import { orgRoleLabel } from '../people/orgRoleLabel';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_SM } from '@/ui/cx';
import { Select, TextField } from '@/ui/fields';

interface GroupSettingsProps {
    group: OrgGroupRow;
    customTiersMeta: CustomTierMeta[];
    groupsState: OrgGroups;
}

function DescriptionEditor({ group, groupsState }: Omit<GroupSettingsProps, 'customTiersMeta'>) {
    const { t } = useTranslation();
    const { editingGroup, setEditingGroup, editGroupDesc, setEditGroupDesc, handleUpdateGroupDesc } = groupsState;
    return (
        <div className="flex items-start gap-2">
            <label className={cx(SETTING_LABEL, 'pt-1.5')}>{t('admin_org.users_description', 'Description')}</label>
            {editingGroup === group.id ? (
                <div className="flex flex-1 items-center gap-1">
                    <TextField
                        type="text"
                        value={editGroupDesc}
                        onChange={e => setEditGroupDesc(e.target.value)}
                        className="h-[var(--ui-height-control-sm)] flex-1 px-2"
                        placeholder={t('admin_org.users_add_desc_ph', 'Add a description...')}
                        onKeyDown={e => e.key === 'Enter' && handleUpdateGroupDesc(group.id)}
                        autoFocus
                    />
                    <IconButton size="sm" icon={Check} onClick={() => handleUpdateGroupDesc(group.id)} label={t('common.save', 'Save')} />
                    <IconButton size="sm" icon={X} onClick={() => setEditingGroup(null)} label={t('common.cancel', 'Cancel')} />
                </div>
            ) : (
                <p className={cx('m-0 flex-1 cursor-pointer pt-1.5 text-[var(--ui-text-muted)] transition-colors hover:text-[var(--ui-text)]', TEXT_SM)}
                    onClick={(e) => { e.stopPropagation(); setEditingGroup(group.id); setEditGroupDesc(group.description || ''); }}>
                    {group.description || <span className="italic text-[var(--ui-text-subtle)]">{t('admin_org.users_click_add_desc', 'Click to add description...')}</span>}
                </p>
            )}
        </div>
    );
}

export function GroupRoleSelect({ group, onChange }: { group: OrgGroupRow; onChange: (groupId: string, role: string) => void }) {
    const { t } = useTranslation();
    return (
        <div className="flex items-center gap-2">
            <label className={SETTING_LABEL}>{t('admin_org.users_group_role', 'Group Role')}</label>
            <Select
                value={group.orgRole || ''}
                onChange={e => onChange(group.id, e.target.value)}
                aria-label={t('admin_org.users_group_role', 'Group Role')}
                wrapperClassName="flex-1"
            >
                <option value="">{t('admin_org.users_user_default', 'User (default)')}</option>
                {ORG_ROLES.map(r => (
                    <option key={r.id} value={r.id}>{orgRoleLabel(t, r.id)}</option>
                ))}
            </Select>
            {group.orgRole && (
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                    {t('admin_org.users_inherit_role', 'All members inherit this role')}
                </span>
            )}
        </div>
    );
}

/** An expanded group's own settings: description, the role it grants, its budget and image limits, the tiers it allows. */
export default function GroupSettings({ group, customTiersMeta, groupsState }: GroupSettingsProps) {
    const { t } = useTranslation();
    const { isSelfHosted } = useDeploymentMode();
    return (
        <div className="space-y-3">
            <p className={cx('m-0 font-medium text-[var(--ui-text-subtle)]', TEXT_SM)}>
                {t('admin.org_group_settings', 'Group Settings')}
            </p>
            <DescriptionEditor group={group} groupsState={groupsState} />
            <GroupRoleSelect group={group} onChange={groupsState.handleUpdateGroupRole} />
            {isSelfHosted && (
                <BudgetEditor
                    showLabel
                    value={group.perUserCostLimit}
                    label={t('admin_org.group_modal_cost_limit', 'AI budget per member per month (€)')}
                    hint={t('admin_org.group_modal_cost_limit_hint', "Every member of this group gets this amount for themselves; it is not shared between them. A member's own budget takes precedence. Leave empty for no limit.")}
                    onSave={v => groupsState.handleUpdateGroupCostLimit(group.id, v)}
                />
            )}
            <ImageLimitsEditor
                value={group.perUserImageLimits}
                label={t('image_limits.group_label', 'Image limits per member')}
                hint={t('image_limits.group_hint', "Each member gets these limits for themselves. A member's own limit comes first; with several groups the most generous one applies. An empty window uses the organisation's default.")}
                onSave={limits => groupsState.handleUpdateGroupImageLimits(group.id, limits)}
            />
            <GroupAllowedTiers group={group} customTiersMeta={customTiersMeta} onChange={groupsState.handleUpdateGroupAllowedTiers} />
        </div>
    );
}
