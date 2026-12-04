import React from 'react';
import { AlertTriangle, ArrowUpCircle, Check, Download, Globe, Inbox, Loader2, Mic, Package, RefreshCw, ShoppingCart, Shield, Target } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import UpdatePolicySelector from './UpdatePolicySelector';
import type { PolicyChange } from './UpdatePolicySelector';
import type { LucideIcon } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { InstallProgress, MarketplaceModuleDetail, MarketplacePricing, ModuleHealthRow } from '@/api/queries/modules.types';
import { CHIP, CHIP_ERROR, CHIP_SUCCESS, CHIP_WARNING, DOT_LIVE } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Tag } from '@/ui/Tag';

/** Server-derived pricing, plus the legacy { model, amountCents } shape older rows still carry. */
type CardPricing = Partial<MarketplacePricing> & { model?: string; amountCents?: number | null };

interface MarketplaceModuleCardProps {
    module: MarketplaceModuleDetail;
    health?: ModuleHealthRow | null;
    awaiting?: boolean;
    installProgress?: InstallProgress | null;
    busy?: boolean;
    onBuy: (module: MarketplaceModuleDetail) => void;
    onInstall: (module: MarketplaceModuleDetail) => void;
    onUpdate: (module: MarketplaceModuleDetail) => void;
    onPaidRefresh: (module: MarketplaceModuleDetail) => void;
    onReactivate: (module: MarketplaceModuleDetail) => void;
    onOpenDetails?: (module: MarketplaceModuleDetail) => void;
    onPolicyChange?: (module: MarketplaceModuleDetail, policy: PolicyChange) => void;
    policyBusy?: boolean;
}

// Hub catalogue card. Distinct from the installed-tab ModuleCard: it consumes a
// MarketplaceModule and renders the buy / entitled / installing / update /
// expired footer variants. Kept separate so the installed card (requirements +
// capabilities) stays untouched.

const NAMED_ICONS: Record<string, LucideIcon> = { shield: Shield, globe: Globe, inbox: Inbox, target: Target, mic: Mic, package: Package };

// Shared with ModuleDetailDrawer (same icon + price rendering there).
export function ModuleIcon({ icon }: { icon?: string | null }) {
    if (icon && icon.length <= 4 && /\p{Extended_Pictographic}/u.test(icon)) {
        return <span className="text-2xl leading-none">{icon}</span>;
    }
    const Glyph = NAMED_ICONS[String(icon || '').toLowerCase()] || Package;
    return <Glyph className="size-6 text-[var(--ui-text-muted)]" strokeWidth={1.75} />;
}

function formatPrice(amountCents?: number | null, currency?: string | null) {
    const amount = (amountCents || 0) / 100;
    try {
        return new Intl.NumberFormat(undefined, {
            style: 'currency',
            currency: currency || 'EUR',
            maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
        }).format(amount);
    } catch {
        return `${amount.toFixed(2)} ${currency || ''}`.trim();
    }
}

// Server-derived typed pricing { type, amount, currency, interval } (v3.1);
// tolerates the legacy { model, amountCents } shape and null (→ free).
export function priceLabel(t: TranslateFn, pricing?: CardPricing | null) {
    const type = pricing?.type || pricing?.model;
    if (!pricing || type === 'free' || !type) return t('modules.price_free');
    const price = formatPrice(pricing.amount ?? pricing.amountCents, pricing.currency);
    if (type === 'subscription') {
        return pricing.interval === 'year'
            ? t('modules.price_per_year', { price })
            : t('modules.price_per_month', { price });
    }
    return t('modules.price_one_time', { price });
}

// Non-terminal install phase → label key. Variable lookup (not a literal t())
// so the i18n guard's literal-call check skips it; every value is in the dict.
const PHASE_KEY: Record<string, string> = {
    downloading: 'modules.installing_download',
    verifying: 'modules.installing_verify',
    migrating: 'modules.installing_migrate',
    activating: 'modules.installing_activate',
};

export default function MarketplaceModuleCard({
    module, health = null, awaiting, installProgress, busy,
    onBuy, onInstall, onUpdate, onPaidRefresh, onReactivate, onOpenDetails, onPolicyChange, policyBusy = false,
}: MarketplaceModuleCardProps) {
    const { t } = useTranslation();
    const expired = module.status === 'expired';
    const installing = installProgress && installProgress.phase !== 'done' && installProgress.phase !== 'error';
    // Runtime chips (M1/M3): quarantined / restart-pending / sideloaded come
    // off the health row; sideloaded modules have no hub Buy/Update actions.
    const quarantined = health?.ledgerStatus === 'quarantined';
    const sideloaded = health?.source === 'sideload';
    const pendingRestart = !!(module.pendingRestart || health?.pendingRestart);
    // Card click opens the drawer; every action button stops propagation.
    const act = (fn: (module: MarketplaceModuleDetail) => void) => (e: React.MouseEvent) => { e.stopPropagation(); fn(module); };

    return (
        <div
            className={cx('relative flex cursor-pointer flex-col gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4 transition-colors hover:border-[var(--ui-border-strong)]')}
            onClick={() => onOpenDetails?.(module)}
            data-testid={`marketplace-card-${module.id}`}
        >
            {/* Status badge */}
            <div className="absolute right-3 top-3">
                {expired ? (
                    <span className={CHIP_WARNING}>
                        <AlertTriangle className="size-3" aria-hidden="true" /> {t('modules.badge_expired')}
                    </span>
                ) : module.installed ? (
                    <span className={CHIP_SUCCESS}>
                        <Check className="size-3" aria-hidden="true" /> {t('modules.badge_imported')}
                    </span>
                ) : module.entitled ? (
                    <span className={CHIP_SUCCESS}>
                        <Check className="size-3" aria-hidden="true" /> {t('modules.badge_purchased')}
                    </span>
                ) : (
                    <span className={CHIP}>
                        {priceLabel(t, module.pricing)}
                    </span>
                )}
            </div>

            {/* Icon + name + category */}
            <div className="flex items-start gap-3 pr-24">
                <ModuleIcon icon={module.icon} />
                <div className="min-w-0">
                    <h2 className={cx('m-0 truncate font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                        {module.name}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {module.category && <Tag label={module.category} />}
                        <Tag label={t('modules.badge_remote')} />
                        {module.latestVersion && (
                            <span className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>v{module.latestVersion}</span>
                        )}
                        {sideloaded && (
                            <span data-testid={`sideloaded-${module.id}`}><Tag label={t('modules.badge_sideloaded')} /></span>
                        )}
                        {quarantined && (
                            <span className={CHIP_ERROR} data-testid={`quarantined-${module.id}`}>
                                <AlertTriangle className="size-3" aria-hidden="true" /> {t('modules.badge_quarantined')}
                            </span>
                        )}
                        {pendingRestart && !quarantined && (
                            <span className={CHIP_WARNING} data-testid={`restart-required-${module.id}`}>
                                <AlertTriangle className="size-3" aria-hidden="true" /> {t('modules.badge_restart_required')}
                            </span>
                        )}
                    </div>
                </div>
            </div>

            {/* Description */}
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {module.description}
            </p>

            {/* Footer — one variant at a time */}
            <div className="mt-auto pt-1">
                {installing ? (
                    <div className={cx('flex items-center gap-2 font-medium text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`install-progress-${module.id}`}>
                        <Loader2 className="size-4 animate-spin text-[var(--ui-accent)]" aria-hidden="true" />
                        {t(PHASE_KEY[installProgress.phase] || 'modules.installing_download')}
                        {typeof installProgress.pct === 'number' && <span className="text-[var(--ui-text-subtle)]">{Math.round(installProgress.pct)}%</span>}
                    </div>
                ) : quarantined ? (
                    <Button variant="secondary" icon={RefreshCw} busy={busy} onClick={act(onReactivate)} className="w-full" data-testid={`reactivate-${module.id}`}>
                        {t('modules.reactivate')}
                    </Button>
                ) : expired && !sideloaded ? (
                    <Button variant="secondary" icon={RefreshCw} busy={busy} onClick={act(onBuy)} className="w-full">
                        {t('modules.renew')}
                    </Button>
                ) : module.installed || sideloaded ? (
                    module.updateAvailable && !sideloaded ? (
                        <div className="flex items-center gap-2">
                            <span className={cx('flex items-center gap-1 font-medium text-[var(--ui-warning)]', TEXT_SM)}>
                                <ArrowUpCircle className="size-4" aria-hidden="true" /> {t('modules.update_available')}
                            </span>
                            <div className="flex-1" />
                            <Button variant="secondary" size="sm" icon={ArrowUpCircle} busy={busy} onClick={act(onUpdate)}>
                                {t('modules.update')}
                            </Button>
                        </div>
                    ) : (
                        <span className={cx('flex items-center gap-1.5 font-medium text-[var(--ui-success)]', TEXT_SM)}>
                            <span className={DOT_LIVE} /> {t('modules.active')}
                        </span>
                    )
                ) : module.entitled ? (
                    <Button variant="secondary" icon={Download} busy={busy} onClick={act(onInstall)} className="w-full">
                        {t('modules.install')}
                    </Button>
                ) : awaiting ? (
                    <div className="flex items-center gap-2">
                        <span className={cx('flex items-center gap-1.5 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`awaiting-${module.id}`}>
                            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> {t('modules.awaiting_payment')}
                        </span>
                        <div className="flex-1" />
                        <Button variant="secondary" size="sm" icon={RefreshCw} busy={busy} onClick={act(onPaidRefresh)}>
                            {t('modules.paid_refresh')}
                        </Button>
                    </div>
                ) : (
                    <Button variant="secondary" icon={ShoppingCart} busy={busy} onClick={act(onBuy)} className="w-full">
                        {t('modules.buy')}
                    </Button>
                )}

                {/* Update policy (channel + pin) — installed hub modules only */}
                {module.installed && !sideloaded && !installing && onPolicyChange && (
                    <div className="mt-3 border-t border-[var(--ui-border)] pt-3">
                        <UpdatePolicySelector
                            policy={module.updatePolicy}
                            busy={policyBusy}
                            onChange={(policy: PolicyChange) => onPolicyChange(module, policy)}
                        />
                    </div>
                )}
            </div>
        </div>
    );
}
