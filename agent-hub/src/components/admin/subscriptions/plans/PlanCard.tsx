import { Building2, Users, Star, Pencil, Trash2, CreditCard, TrendingUp, Cloud } from 'lucide-react';
import type { PlanRecord } from './usePlanForm';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { CURRENCY_SYMBOL } from '../constants';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';
import { StatRow, StatGrid } from '../ui/StatRow';

interface PlanCardProps {
    plan: PlanRecord;
    onEdit: () => void;
    onDelete: () => void;
    onSyncStripe: () => Promise<void>;
    syncing: boolean;
}

export function PlanCard({ plan, onEdit, onDelete, onSyncStripe, syncing }: PlanCardProps) {
    const { t } = useTranslation();
    const isConsumer = plan.plan_type === 'consumer';
    const sym = CURRENCY_SYMBOL[plan.currency as string] || '€';
    const metered = plan.billing_model === 'metered';
    const perSeat = !!plan.per_seat && !metered && !isConsumer;
    const isPaid = metered || (plan.price != null && plan.price > 0);
    const isFree = !metered && plan.price != null && plan.price === 0;

    return (
        <Card className="flex flex-col" hover>
            {/* Header: badges */}
            <div className="mb-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                        <Badge tone={isConsumer ? 'success' : 'sky'} icon={isConsumer ? Users : Building2} size="sm">
                            {isConsumer ? t('admin_subscriptions.plan_card_consumer', 'Consumer') : t('admin_subscriptions.plan_card_org', 'Org')}
                        </Badge>
                        {perSeat && (
                            <Badge tone="teal" icon={Users} size="sm">{t('admin_subscriptions.plan_card_per_seat', 'Per seat')}</Badge>
                        )}
                        {isFree && (
                            <Badge tone="success" size="sm">{t('admin_subscriptions.plan_card_free', 'Free')}</Badge>
                        )}
                        {plan.is_default && (
                            <Badge tone="warning" icon={Star} size="sm">{t('admin_subscriptions.plan_card_default', 'Default')}</Badge>
                        )}
                        {plan.is_public && (
                            <Badge tone="info" size="sm">{t('admin_subscriptions.plan_card_public', 'Public')}</Badge>
                        )}
                        {plan.nc_only && (
                            <Badge tone="sky" icon={Cloud} size="sm">{t('admin_subscriptions.plan_card_nc_only', 'Nextcloud only')}</Badge>
                        )}
                    </div>
                    <h3 className="truncate text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]" title={plan.name}>{plan.name}</h3>
                    {plan.tagline && <div className={cx('mt-0.5 line-clamp-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{plan.tagline}</div>}
                </div>
            </div>

            {/* Price line */}
            <div className="mb-4">
                {metered ? (
                    <div className="flex items-baseline gap-2">
                        <TrendingUp className="size-5 self-center text-[var(--ui-success)]" />
                        <span className="text-[length:var(--ui-text-2xl)] font-semibold leading-[var(--ui-leading-2xl)] text-[var(--ui-text)]">
                            {t('admin_subscriptions.plan_card_payg', 'PAYG · +{percent}%', { percent: Number(plan.markup_percent ?? 0).toFixed((plan.markup_percent as number) % 1 === 0 ? 0 : 1) })}
                        </span>
                        <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('admin_subscriptions.plan_card_metered', 'metered / {interval}', { interval: plan.billing_interval || t('admin_subscriptions.plan_card_month', 'month') })}</span>
                    </div>
                ) : plan.price != null ? (
                    <div className="flex items-baseline gap-2">
                        <span className="text-[length:var(--ui-text-3xl)] font-semibold tabular-nums leading-[var(--ui-leading-3xl)] text-[var(--ui-text)]">{sym}{plan.price.toFixed(2)}</span>
                        <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>/ {perSeat ? t('admin_subscriptions.plan_card_seat_month', 'seat / month') : (plan.billing_interval || t('admin_subscriptions.plan_card_month', 'month'))}</span>
                        {(plan.trial_days as number) > 0 && (
                            <Badge tone="success" size="sm" className="ml-auto">{t('admin_subscriptions.plan_card_trial_days', '{days}d trial', { days: plan.trial_days })}</Badge>
                        )}
                    </div>
                ) : (
                    <div className={cx('font-semibold text-[var(--ui-text-muted)]', TEXT_MD)}>{t('admin_subscriptions.plan_card_free_internal', 'Free / Internal')}</div>
                )}
            </div>

            {/* Description */}
            {plan.description && (
                <p className={cx('mb-3 line-clamp-2 text-[var(--ui-text-muted)]', TEXT_SM)}>{plan.description}</p>
            )}

            {/* Key limits — cost cap + capacity */}
            <StatGrid className="mb-4">
                <StatRow label={t('admin_subscriptions.plan_card_cost_cap', 'Cost cap')} value={plan.max_cost_per_month} unit="€" />
                <StatRow label={t('admin_subscriptions.plan_card_users', 'Users')} value={plan.max_users} />
                <StatRow label="Agents"   value={plan.max_agents} />
                <StatRow label={t('admin_subscriptions.plan_card_kb', 'KB')} value={plan.max_knowledge_sources} />
            </StatGrid>

            {/* Stripe sync status — only relevant for paid plans */}
            {isPaid && (
                <div className="mb-3">
                    {plan.stripe_price_id ? (
                        <span className={cx('inline-flex items-center gap-1.5 font-medium text-[var(--ui-text)]', TEXT_SM)}>
                            <CreditCard className="size-4 text-[var(--ui-success)]" aria-hidden="true" />
                            {t('admin_subscriptions.plan_card_synced', 'Stripe synced')}
                        </span>
                    ) : (
                        <Button
                            variant="secondary"
                            size="sm"
                            icon={CreditCard}
                            onClick={onSyncStripe}
                            busy={syncing}
                        >
                            {syncing ? t('admin_subscriptions.plan_card_syncing', 'Syncing…') : t('admin_subscriptions.plan_card_sync', 'Sync to Stripe')}
                        </Button>
                    )}
                </div>
            )}

            {/* Actions */}
            <div className="mt-auto flex items-center gap-2 border-t border-[var(--ui-border)] pt-3">
                <Button variant="secondary" icon={Pencil} onClick={onEdit} className="flex-1">
                    {t('admin_subscriptions.plan_card_edit', 'Edit')}
                </Button>
                <IconButton icon={Trash2} label={t('admin_subscriptions.plan_card_delete', 'Delete plan')} onClick={onDelete} />
            </div>
        </Card>
    );
}
