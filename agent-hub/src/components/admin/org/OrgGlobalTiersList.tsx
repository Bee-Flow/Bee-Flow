import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface GlobalTier {
    id: string;
    label?: string;
    icon?: string;
}

/** The custom tiers the system administrator provides, read-only, under an organisation's own tiers. */
export default function OrgGlobalTiersList({ tiers }: { tiers: GlobalTier[] }) {
    const { t } = useTranslation();
    if (tiers.length === 0) return null;
    return (
        <div className="mt-8 border-t border-[var(--ui-border)] pt-8">
            <h4 className="m-0 mb-1 font-semibold text-[var(--ui-text)] text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)]">{t('admin_org.custom_tiers_global_title', 'Global tiers (read-only)')}</h4>
            <p className={cx('m-0 mb-3 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('admin_org.custom_tiers_global_desc', "These tiers are provided by the system administrator. Your members can see them subject to the group permissions you've set.")}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {tiers.map(tier => (
                    <div key={tier.id} className="flex items-center gap-2 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2">
                        <span aria-hidden="true" className={TEXT_MD}>{tier.icon || '✨'}</span>
                        <div className="min-w-0 flex-1">
                            <div className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)} title={tier.label}>{tier.label}</div>
                            <div className={cx('truncate text-[var(--ui-text-muted)]', TEXT_XS)} title={tier.id}>{tier.id}</div>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
