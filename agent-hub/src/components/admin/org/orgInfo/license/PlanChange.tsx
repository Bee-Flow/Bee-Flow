import { ArrowRight, ExternalLink, Zap } from 'lucide-react';
import type { Ref } from 'react';
import { intervalLabel, planCurrencySymbol, useLicenseText } from './licenseShared';
import type { BillingPlan, OrgSubscription, PlanLimits } from './licenseShared';
import { PLAN_CARD, PLAN_DESC, PLAN_INTERVAL, PLAN_NAME, PLAN_PRICE, PlanCaps } from './PlanOffers';
import { SECTION_HEADING } from '../orgInfoShared';
import type { OrgSubscriptionState } from './useOrgSubscription';
import { hasPaidBillingRelationship } from '@/utils/billing';
import { CHIP, CHIP_ERROR, CHIP_SUCCESS } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';

/** The chip of a subscription status: active is good news, a suspension or an open payment action bad. */
function statusChip(status: string | undefined): string {
    if (status === 'active') return CHIP_SUCCESS;
    if (status === 'suspended' || status === 'manual_action_required') return CHIP_ERROR;
    return CHIP;
}

type PickerState = Pick<OrgSubscriptionState, 'handleSelectChange' | 'previewLoading' | 'changeTarget'>;

function ChangePlanCard({ plan, handleSelectChange, previewLoading, changeTarget }: PickerState & { plan: BillingPlan }) {
    const { t } = useLicenseText();
    const sym = planCurrencySymbol(plan.currency);
    const isDown = plan.direction === 'downgrade';
    return (
        <div className={PLAN_CARD}>
            <div className="flex items-center justify-between">
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                        <h4 className={PLAN_NAME}>{plan.name}</h4>
                        <span className={CHIP}>
                            {isDown ? t('org.downgrade', 'Downgrade') : t('org.upgrade', 'Upgrade')}
                        </span>
                    </div>
                    {plan.description && <p className={PLAN_DESC}>{plan.description}</p>}
                    <PlanCaps plan={plan} />
                </div>
                <div className="flex items-center gap-3 ml-4">
                    <div className="text-right">
                        <div className={PLAN_PRICE}>{sym}{Number(plan.price).toFixed(2)}</div>
                        <div className={PLAN_INTERVAL}>/ {intervalLabel(t, plan.billing_interval)}</div>
                    </div>
                    <Button
                        variant="secondary"
                        icon={ArrowRight}
                        onClick={() => handleSelectChange(plan)}
                        busy={previewLoading && changeTarget?.id === plan.id}
                        disabled={previewLoading || !plan.has_stripe_price}
                    >
                        {isDown ? t('org.downgrade', 'Downgrade') : t('org.upgrade_button', 'Upgrade')}
                    </Button>
                </div>
            </div>
        </div>
    );
}

/**
 * Inline Change Plan picker. Drives the in-app plan-change endpoint — no new
 * Stripe Checkout session. The server provides changeable_plans (both
 * directions, same scope + interval). Selecting one opens a confirmation
 * modal with the prorated cost preview.
 */
export function ChangePlanPicker({ plans, pickerRef, ...state }: PickerState & { plans: BillingPlan[]; pickerRef: Ref<HTMLDivElement> }) {
    const { t } = useLicenseText();
    return (
        <div ref={pickerRef} className="space-y-3">
            <div className="flex items-center gap-2">
                <Zap className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <h3 className={SECTION_HEADING}>{t('org.change_plan', 'Change plan')}</h3>
            </div>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('org.change_plan_hint', 'Upgrades take effect immediately (prorated). Downgrades take effect at the end of your current billing period.')}
            </p>
            <div className="grid gap-3">
                {plans.map(plan => <ChangePlanCard key={plan.id} plan={plan} {...state} />)}
            </div>
        </div>
    );
}

interface PlanSummaryCardProps {
    sub: OrgSubscription;
    limits: PlanLimits;
    canChangePlan: boolean;
    billing: Pick<OrgSubscriptionState, 'showChangePlan' | 'setShowChangePlan' | 'handleManageBilling' | 'portalLoading'>;
}

/** The plan the org is on: name, status, cycle start, the plan actions and the cost cap. */
export function PlanSummaryCard({ sub, limits, canChangePlan, billing }: PlanSummaryCardProps) {
    const { t, fmtDate } = useLicenseText();
    const { showChangePlan, setShowChangePlan, handleManageBilling, portalLoading } = billing;
    return (
        <div className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)]">
            <div className="flex flex-wrap items-center justify-between gap-3 p-5">
                <div className="flex items-center gap-4">
                    <div className="flex size-12 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-surface)]">
                        <Zap className="size-6 text-[var(--ui-text)]" strokeWidth={1.75} aria-hidden="true" />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h3 className={SECTION_HEADING}>{sub.plan_name || t('org.custom_plan', 'Custom')}</h3>
                            <span className={statusChip(sub.status)}>
                                {sub.status === 'manual_action_required' ? t('org.sub_status_manual_action_required', 'Payment action required') : sub.status}
                            </span>
                        </div>
                        <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                            {t('org.billing_started', 'Billing cycle started {date}', { date: sub.billing_cycle_start ? fmtDate(sub.billing_cycle_start) : '—' })}
                        </p>
                    </div>
                </div>
                {/* Change plan / Manage Billing actions. The toggle shows when the
                    sub is Stripe-managed, the server offers a changeable plan (up or
                    down), and we're not mid-cancellation. */}
                {canChangePlan && (
                    <Button
                        variant="secondary"
                        size="sm"
                        icon={Zap}
                        aria-expanded={showChangePlan}
                        onClick={() => setShowChangePlan(v => !v)}
                    >
                        {showChangePlan
                            ? t('org.change_plan_close', 'Close')
                            : t('org.change_plan', 'Change plan')}
                    </Button>
                )}
                {/* BFSF-241: only show the Stripe Customer Portal link for a real
                    paying relationship. Free/trial/no-invoice customers got an
                    empty "no invoice history" portal showing global payment
                    methods (Pix/Kakao/Amazon) that don't match our checkout.
                    Shared predicate (utils/billing.js) mirrors the server gate. */}
                {hasPaidBillingRelationship(sub) && (
                    <Button variant="secondary" size="sm" icon={ExternalLink} onClick={handleManageBilling} busy={portalLoading}>
                        {t('org.manage_billing', 'Manage Billing')}
                    </Button>
                )}
                {limits.max_cost_per_month != null && limits.max_cost_per_month !== -1 && (
                    <div className="text-right">
                        <div className="font-semibold text-[var(--ui-text)] text-[length:var(--ui-text-xl)] leading-[var(--ui-leading-xl)]">€{Number(limits.max_cost_per_month).toFixed(2)}</div>
                        <div className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{t('org.cost_cap_month')}</div>
                    </div>
                )}
            </div>
            {/* AI usage is read out once, in "Usage this period" below
                (as % of the cost cap, with the warning colours). */}
        </div>
    );
}
