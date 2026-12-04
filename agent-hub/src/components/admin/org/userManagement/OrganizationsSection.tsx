import { Building2, Edit2, Plus, Trash2, Unlink } from 'lucide-react';
import { EmptyState } from '@/ui/EmptyState';
import type { TranslateFn } from '@/hooks/useTranslation';
import { API_BASE } from '@/utils/helpers';
import { cx, TEXT_SM } from '@/ui/cx';
import { ORG_SOURCE_KEY } from './constants';
import { AddButton, EntityList, EntityRow, OrgIcon, RowAction } from './EntityRows';
import type { AdminOrganization } from './types';

export interface OrganizationsSectionProps {
    organizations: AdminOrganization[];
    isFullAdmin: boolean | undefined;
    onAddOrg: () => void;
    onEditOrg: (org: AdminOrganization) => void;
    onDeleteOrg: (orgId: string) => void;
    onRemoveNcBinding: (org: AdminOrganization) => void;
    t: TranslateFn;
}

export default function OrganizationsSection({ organizations, isFullAdmin, onAddOrg, onEditOrg, onDeleteOrg, onRemoveNcBinding, t }: OrganizationsSectionProps) {
    return (
        <div>
            {/* The page header is the dashboard's (the Organisations row); the add action stays with the list. */}
            {isFullAdmin && (
                <div className="mb-4 flex justify-end">
                    <AddButton onClick={onAddOrg} icon={Plus}>{t('admin_org.orgs_section_add', 'Add organisation')}</AddButton>
                </div>
            )}
            {organizations.length === 0 ? (
                <EmptyState
                    icon={Building2}
                    title={t('admin_no_org.orgs_empty_title', 'No organisations yet')}
                    message={t('admin_no_org.orgs_empty_desc', 'An organisation holds its people, groups, models and settings. Add the first one to get started.')}
                />
            ) : <EntityList>
                {organizations.map(org => (
                    <EntityRow
                        key={org.id}
                        icon={org.logo
                            ? <img src={org.logo.startsWith('/') ? `${API_BASE}${org.logo}` : org.logo} alt={org.name} className="h-8 w-8 object-contain" />
                            : <OrgIcon />}
                        title={org.name}
                        description={org.description}
                        details={<>
                            {org.nc_instance_id && <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin.org_nc_bound_label')}: {org.nc_base_url || org.nc_instance_id}</p>}
                            <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin.org_source_label')}: {t(ORG_SOURCE_KEY[org.registrationSource || ''] || 'admin.org_source_unknown')}</p>
                        </>}
                        actions={<>
                            <RowAction label={`${t('common.edit', 'Edit')} ${org.name}`} onClick={() => onEditOrg(org)} icon={Edit2} />
                            {isFullAdmin && org.nc_instance_id && <RowAction label={t('admin.org_nc_remove_title')} onClick={() => onRemoveNcBinding(org)} icon={Unlink} />}
                            {isFullAdmin && <RowAction label={`${t('common.delete', 'Delete')} ${org.name}`} onClick={() => onDeleteOrg(org.id)} icon={Trash2} />}
                        </>}
                    />
                ))}
            </EntityList>}
        </div>
    );
}
