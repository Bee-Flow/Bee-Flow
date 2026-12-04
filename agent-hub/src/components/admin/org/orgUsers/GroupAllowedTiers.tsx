import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';

/** The label column of a group setting (GroupSettings uses it too). */
export const SETTING_LABEL = cx('w-28 shrink-0 text-[var(--ui-text-muted)]', TEXT_SM);
import type { CustomTierMeta, OrgGroupRow } from '../useOrgDirectory';

interface TierPill {
    id: string;
    label?: string;
    icon?: string;
    description?: string;
}

const STANDARD_TIERS: TierPill[] = [
    { id: 'fast', label: 'Fast', icon: '⚡' },
    { id: 'thinking', label: 'Thinking', icon: '🧠' },
    { id: 'writer', label: 'Writer', icon: '✍️' },
    { id: 'pro', label: 'Deep Thinking', icon: '✨' },
];

interface GroupAllowedTiersProps {
    group: OrgGroupRow;
    customTiersMeta: CustomTierMeta[];
    onChange: (groupId: string, allowedTiers: string[]) => void;
}

/** Allowed tiers — standard + custom. Empty array = no restriction (all tiers). */
export default function GroupAllowedTiers({ group, customTiersMeta, onChange }: GroupAllowedTiersProps) {
    const { t } = useTranslation();
    const allowed = Array.isArray(group.allowedTiers) ? group.allowedTiers : [];
    const unrestricted = allowed.length === 0;
    const toggleTier = (tierId: string) => {
        const set = new Set(allowed);
        if (set.has(tierId)) set.delete(tierId);
        else set.add(tierId);
        onChange(group.id, Array.from(set));
    };
    const clearAll = () => onChange(group.id, []);
    const renderPill = (tier: TierPill) => {
        // When unrestricted, render pills muted as inactive so clicking
        // feels like "selecting this one tier to restrict to" rather than
        // deselecting from an all-selected state. Selected is ink, as every
        // selected choice in the dashboard.
        const active = !unrestricted && allowed.includes(tier.id);
        // A chip of the dialect, hand-built: it keeps the tier's description as its tooltip.
        return (
            <button
                key={tier.id}
                type="button"
                onClick={() => toggleTier(tier.id)}
                aria-pressed={active}
                className={cx(
                    'rounded-full border px-2.5 py-1 font-medium transition-colors',
                    active
                        ? 'border-[var(--ui-text)] bg-[var(--ui-bg-selected)] text-[var(--ui-text)]'
                        : 'border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-[var(--ui-text-muted)] hover:border-[var(--ui-border-strong)]',
                    TEXT_SM, FOCUS_RING,
                )}
                title={tier.description || ''}
            >
                {tier.icon || '✨'} {tier.label || tier.id}
            </button>
        );
    };
    return (
        <div className="flex items-start gap-2">
            <label className={cx(SETTING_LABEL, 'pt-1.5')}>{t('admin_org.users_allowed_tiers', 'Allowed tiers')}</label>
            <div className="flex-1 space-y-2">
                <div className="flex flex-wrap gap-1.5">
                    {STANDARD_TIERS.map(tier => renderPill(tier))}
                    {customTiersMeta.map(tier => renderPill(tier))}
                </div>
                <div className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
                    {unrestricted ? (
                        <span>{t('admin_org.users_no_restriction', 'No restriction set: members can use every tier. Click a pill to restrict access to only selected tiers.')}</span>
                    ) : (
                        <>
                            <span>{allowed.length === 1 ? t('admin_org.users_tier_permitted_one', '{n} tier permitted. Members of other groups may still see additional tiers through those groups.', { n: allowed.length }) : t('admin_org.users_tier_permitted_other', '{n} tiers permitted. Members of other groups may still see additional tiers through those groups.', { n: allowed.length })}</span>
                            <Button variant="ghost" size="sm" onClick={clearAll}>
                                {t('admin_org.users_clear_restrictions', 'Clear restrictions')}
                            </Button>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
