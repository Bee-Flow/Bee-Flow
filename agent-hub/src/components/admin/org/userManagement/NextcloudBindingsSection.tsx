import { Activity, Cloud, Unlink } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { AdminOrganization } from './types';
import { EntitySectionIntro } from './EntityRows';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';

export interface NextcloudBindingsSectionProps {
    organizations: AdminOrganization[];
    onNavigate?: (path: string) => void;
    onRemoveNcBinding: (org: AdminOrganization) => void;
    t: TranslateFn;
}

export default function NextcloudBindingsSection({ organizations, onNavigate, onRemoveNcBinding, t }: NextcloudBindingsSectionProps) {
    const bound = organizations.filter(o => o.nc_instance_id);
    return (
        <div>
            {/* The page (Nextcloud instances) and its Bindings tab name the section; the hint stays. */}
            <EntitySectionIntro description={t('admin.nc_bindings_desc')} />
            {bound.length === 0 ? (
                <EmptyState icon={Cloud} message={t('admin.nc_bindings_empty')} />
            ) : (
                <div className="overflow-x-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]">
                    <table className={cx('w-full', TEXT_MD)}>
                        <thead>
                            <tr className={cx('bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]', TEXT_SM)}>
                                <th className="text-left font-medium px-4 py-2">{t('admin.nc_bindings_col_org')}</th>
                                <th className="text-left font-medium px-4 py-2">{t('admin.nc_bindings_col_url')}</th>
                                <th className="text-left font-medium px-4 py-2">{t('admin.nc_bindings_col_instance')}</th>
                                <th className="text-left font-medium px-4 py-2">{t('admin.nc_bindings_col_bound')}</th>
                                <th className="px-4 py-2"></th>
                            </tr>
                        </thead>
                        <tbody>
                            {bound.map(org => (
                                <tr key={org.id} className="border-t border-[var(--ui-border)]">
                                    <td className="px-4 py-2 text-[var(--ui-text)]">{org.name}<span className={cx('block text-[var(--ui-text-muted)]', TEXT_SM)}>{org.id}</span></td>
                                    <td className="px-4 py-2 text-[var(--ui-text-muted)]">{org.nc_base_url || '—'}</td>
                                    <td className={cx('px-4 py-2 font-mono text-[var(--ui-text-muted)]', TEXT_SM)}>{org.nc_instance_id}</td>
                                    <td className="px-4 py-2 text-[var(--ui-text-muted)]">{org.nc_provisioned_at ? new Date(org.nc_provisioned_at).toLocaleDateString() : '—'}</td>
                                    <td className="px-4 py-2 text-right whitespace-nowrap">
                                        <Button variant="ghost" size="sm" icon={Activity} onClick={() => { if (onNavigate) onNavigate(`admin/nextcloud-instances/health/${org.id}`); }}>{t('admin.ch_health_link', 'Health')}</Button>
                                        <Button variant="ghost" size="sm" icon={Unlink} onClick={() => onRemoveNcBinding(org)}>{t('admin.org_nc_remove_title')}</Button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
