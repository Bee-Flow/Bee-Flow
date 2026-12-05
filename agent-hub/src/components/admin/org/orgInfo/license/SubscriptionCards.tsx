import { BarChart3, Bot, CreditCard, Database, DollarSign, Info, Plus, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { intervalLabel, useLicenseText } from './licenseShared';
import type { OrgSubscription, PlanLimits, SubscriptionBilling } from './licenseShared';
import { currencySym, SECTION_HEADING, UsageBar } from '../orgInfoShared';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/** A card of this page: a hairline border and no fill. */
const LICENSE_CARD = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-5';
/** The muted line of meta text under a figure or a heading. */
const META = cx('text-[var(--ui-text-muted)]', TEXT_SM);

function SeatsHint({ className }: { className: string }) {
    const { t } = useLicenseText();
    return (
        <div className={className}>
            <Info className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('org.add_user_hint', 'Inviting a user adds a seat to your plan. Extra seats are billed per user per month and prorated for the current period.')} {t('org.seats_proration_note', 'Stripe prorates the difference on your next invoice.')}</span>
        </div>
    );
}

function PerSeatLine({ billing, onAddUser }: { billing: SubscriptionBilling; onAddUser: () => void }) {
    const { t } = useLicenseText();
    return (
        <div className="mt-3 border-t border-[var(--ui-border)] pt-3">
            <div className={cx('flex items-center justify-between', TEXT_SM)}>
                <span className="text-[var(--ui-text-muted)]">
                    {billing.seat_quantity} × {currencySym(billing.plan_currency)}{Number(billing.plan_price).toFixed(2)} {t('org.per_seat', '/ seat')}
                </span>
                <span className="flex items-center gap-2">
                    <span className="font-medium text-[var(--ui-text)]">
                        {billing.seat_quantity} {billing.seat_quantity === 1 ? t('org.seat', 'seat') : t('org.seats', 'seats')}
                    </span>
                    {/* BFSF-251: the Add-user CTA must exist on EVERY
                        per-seat sub — the plan-limits card below filters
                        out unlimited (-1/null) tiles, so per-seat plans
                        without a finite max_users lost the CTA entirely. */}
                    <Button variant="secondary" size="sm" icon={Plus} onClick={onAddUser}>
                        {t('org.add_user', 'Add user')}
                    </Button>
                </span>
            </div>
            <SeatsHint className={cx('mt-2 flex items-start gap-2', META)} />
        </div>
    );
}

interface BillingCardProps {
    sub: OrgSubscription;
    billing: SubscriptionBilling;
    cancelBusy: boolean;
    onCancel: () => void;
    onAddUser: () => void;
}

/** What the subscription costs per cycle, its seats, and the cancel action. */
export function BillingCard({ sub, billing, cancelBusy, onCancel, onAddUser }: BillingCardProps) {
    const { t } = useLicenseText();
    return (
        <div className={LICENSE_CARD}>
            <h3 className={cx(SECTION_HEADING, 'mb-3 flex items-center gap-2')}>
                <CreditCard className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                {t('org.subscription', 'Subscription')}
            </h3>
            <div className="flex items-baseline justify-between">
                <span className={META}>{t('org.billed_per_cycle', 'Billed per cycle')}</span>
                <span className="font-semibold text-[var(--ui-text)] text-[length:var(--ui-text-2xl)] leading-[var(--ui-leading-2xl)]">
                    {currencySym(billing.plan_currency)}{Number(billing.subscription_total).toFixed(2)}
                    <span className={cx('ml-1 font-normal text-[var(--ui-text-muted)]', TEXT_SM)}>/ {intervalLabel(t, billing.billing_interval)}</span>
                </span>
            </div>
            {billing.per_seat && <PerSeatLine billing={billing} onAddUser={onAddUser} />}
            {/* Cancel-at-period-end action. Muted — destructive but reversible
                (the Reactivate banner appears on success). Hidden during the
                scheduled-cancel window since the banner has its own undo CTA. */}
            {sub.stripe_subscription_id && sub.status === 'active' && !sub.cancel_at_period_end && (
                <div className="mt-3 flex justify-end border-t border-[var(--ui-border)] pt-3">
                    <Button variant="ghost" size="sm" onClick={onCancel} busy={cancelBusy} className="-mr-3">
                        {t('org.cancel_subscription', 'Cancel subscription')}
                    </Button>
                </div>
            )}
        </div>
    );
}

/** Usage this period — AI usage shown as % of the cap only (no € amount). */
export function UsageCard({ used, limit }: { used: number; limit: number | null | undefined }) {
    const { t } = useLicenseText();
    return (
        <div className={cx(LICENSE_CARD, 'space-y-4')}>
            <div className="flex items-center gap-2">
                <BarChart3 className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <h3 className={SECTION_HEADING}>{t('org.usage_this_period')}</h3>
            </div>

            <UsageBar
                label={t('org.ai_usage', 'AI usage')}
                icon={DollarSign}
                used={used}
                limit={limit}
                percentOnly
            />
        </div>
    );
}

interface LimitItem {
    key: 'users' | 'agents' | 'knowledge';
    label: string;
    icon: LucideIcon;
    val: number;
}

function LimitTile({ item, seatQuantity, showAddUser, onAddUser }: { item: LimitItem; seatQuantity: number | null | undefined; showAddUser: boolean; onAddUser: () => void }) {
    const { t } = useLicenseText();
    const Icon = item.icon;
    return (
        <div className="flex items-center gap-3 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-3">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-surface)]">
                <Icon className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <div>
                <div className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    {/* BFSF-251: on the Users tile show LIVE seats vs the
                        plan limit, not the bare cap — "1 Gebruiker" told
                        the reporter nothing about usage or headroom. */}
                    {item.key === 'users' && seatQuantity != null
                        ? `${seatQuantity} / ${Number(item.val).toLocaleString()}`
                        : Number(item.val).toLocaleString()}
                </div>
                <div className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{item.label}</div>
            </div>
            {/* BFSF-251: direct seat/user add from the Users card —
                unless the billing card above already offers it. */}
            {item.key === 'users' && showAddUser && (
                <Button variant="secondary" size="sm" icon={Plus} onClick={onAddUser} className="ml-auto">
                    {t('org.add_user', 'Add user')}
                </Button>
            )}
        </div>
    );
}

interface PlanLimitsCardProps {
    sub: OrgSubscription;
    limits: PlanLimits;
    /** The billing card already carries "Add user" and the seat hint. */
    billingCardHasSeats: boolean;
    onAddUser: () => void;
}

/**
 * Plan limits grid — only renders concrete caps; ∞ tiles are hidden, and the
 * whole card collapses when no limits are set and there are no notes.
 */
export function PlanLimitsCard({ sub, limits, billingCardHasSeats, onAddUser }: PlanLimitsCardProps) {
    const { t } = useLicenseText();
    const limitItems = ([
        { key: 'users', label: t('org.users'), icon: Users, val: limits.max_users },
        { key: 'agents', label: t('org.agents'), icon: Bot, val: limits.max_agents },
        { key: 'knowledge', label: t('org.knowledge_sources'), icon: Database, val: limits.max_knowledge_sources },
    ] as Array<Omit<LimitItem, 'val'> & { val: number | null | undefined }>)
        .filter((it): it is LimitItem => it.val !== null && it.val !== undefined && it.val !== -1);
    if (limitItems.length === 0 && !sub.notes) return null;
    return (
        <div className={LICENSE_CARD}>
            <h3 className={cx(SECTION_HEADING, 'mb-4')}>{t('org.plan_limits')}</h3>
            {limitItems.length > 0 && (
                <div className="grid grid-cols-2 gap-3">
                    {limitItems.map(item => (
                        <LimitTile
                            key={item.label}
                            item={item}
                            seatQuantity={sub.billing?.seat_quantity}
                            showAddUser={!billingCardHasSeats}
                            onAddUser={onAddUser}
                        />
                    ))}
                </div>
            )}
            {/* BFSF-251: per-seat plans bill each invited user; surface how the
                proration works so adding a seat isn't a surprise on the invoice. */}
            {sub.billing?.per_seat && !billingCardHasSeats && (
                <SeatsHint className={cx('mt-3 flex items-start gap-2', META)} />
            )}
            {sub.notes && (
                <div className={limitItems.length > 0 ? 'mt-4 border-t border-[var(--ui-border)] pt-4' : ''}>
                    <p className={cx('m-0', META)}>
                        <span className="font-medium text-[var(--ui-text)]">{t('org.notes')}: </span>
                        {sub.notes}
                    </p>
                </div>
            )}
        </div>
    );
}
