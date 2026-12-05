import { Plus, Shield } from 'lucide-react';
import GroupCard from './GroupCard';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { Select, TextField } from '@/ui/fields';
import type { CustomTierMeta, OrgGroupRow, OrgMember, Organization } from '../useOrgDirectory';
import type { OrgGroups } from '../useOrgGroups';

interface GroupsSectionProps {
    orgGroups: OrgGroupRow[];
    orgUsers: OrgMember[];
    organizations: Organization[];
    customTiersMeta: CustomTierMeta[];
    groupsState: OrgGroups;
}

function CreateGroupForm({ organizations, groupsState }: Pick<GroupsSectionProps, 'organizations' | 'groupsState'>) {
    const { t } = useTranslation();
    const {
        setShowCreateGroup, newGroupName, setNewGroupName, newGroupDesc, setNewGroupDesc,
        newGroupOrg, setNewGroupOrg, creatingGroup, handleCreateGroup,
    } = groupsState;
    return (
        <div className="space-y-3 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] p-4">
            <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('admin.org_new_group', 'Create New Group')}</h3>
            <TextField
                type="text"
                value={newGroupName}
                onChange={e => setNewGroupName(e.target.value)}
                className="w-full"
                placeholder={t('admin_org.users_group_name_ph', 'Group name')}
                autoFocus
            />
            <TextField
                type="text"
                value={newGroupDesc}
                onChange={e => setNewGroupDesc(e.target.value)}
                className="w-full"
                placeholder={t('admin_org.users_desc_optional_ph', 'Description (optional)')}
            />
            {organizations.length > 1 && (
                <Select
                    value={newGroupOrg}
                    onChange={e => setNewGroupOrg(e.target.value)}
                    wrapperClassName="w-full"
                >
                    {organizations.map(org => (
                        <option key={org.id} value={org.id}>{org.name}</option>
                    ))}
                </Select>
            )}
            <div className="flex gap-2 justify-end">
                <Button variant="secondary" onClick={() => { setShowCreateGroup(false); setNewGroupName(''); setNewGroupDesc(''); }}>
                    {t('admin.org_cancel', 'Cancel')}
                </Button>
                <Button variant="primary" onClick={handleCreateGroup} busy={creatingGroup} disabled={!newGroupName.trim()}>
                    {creatingGroup ? t('admin.org_creating', 'Creating...') : t('admin.org_create', 'Create')}
                </Button>
            </div>
        </div>
    );
}

/** The Groups tab: the create form (or its button) and one card per group. */
export default function GroupsSection({ orgGroups, orgUsers, organizations, customTiersMeta, groupsState }: GroupsSectionProps) {
    const { t } = useTranslation();
    const { showCreateGroup, setShowCreateGroup } = groupsState;
    return (
        <div className="space-y-4">
            {/* Create group */}
            {!showCreateGroup ? (
                <div className="flex justify-end">
                    <Button variant="primary" icon={Plus} onClick={() => setShowCreateGroup(true)}>
                        {t('admin.org_new_group', 'Create New Group')}
                    </Button>
                </div>
            ) : (
                <CreateGroupForm organizations={organizations} groupsState={groupsState} />
            )}

            {/* Groups list */}
            {orgGroups.length === 0 && !showCreateGroup ? (
                <EmptyState
                    icon={Shield}
                    title={t('admin.org_no_groups', 'No groups yet')}
                    message={t('admin_org.users_groups_intro', 'Groups let you organise users and control which agents they can access. Create a group to get started.')}
                />
            ) : (
                <div className="grid gap-3">
                    {orgGroups.map(group => (
                        <GroupCard
                            key={group.id}
                            group={group}
                            orgUsers={orgUsers}
                            customTiersMeta={customTiersMeta}
                            groupsState={groupsState}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}
