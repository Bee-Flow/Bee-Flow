import { ArrowRight, CreditCard, Zap } from 'lucide-react';
import { intervalLabel, planCurrencySymbol, useLicenseText } from './licenseShared';
import type { BillingPlan } from './licenseShared';
import { ALERT_WARNING, CHIP_SUCCESS, CHIP_WARNING } from '@/components/shared/adminUi';
import { SECTION_HEADING } from '../orgInfoShared';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/** A plan on offer: a hairline card that darkens its border on hover. */
export const PLAN_CARD = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-4 transition-colors hover:border-[var(--ui-border-strong)]';
/** A box around a list of plans or a placeholder: the same hairline, no fill. */
export const PLAN_BOX = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-5';
/** The plan's name, its description and its price. */
export const PLAN_NAME = cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD);
export const PLAN_DESC = cx('m-0 mb-2 text-[var(--ui-text-muted)]', TEXT_SM);
export const PLAN_PRICE = 'font-semibold text-[var(--ui-text)] text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)]';
export const PLAN_INTERVAL = cx('text-[var(--ui-text-muted)]', TEXT_XS);

interface CheckoutProps {
    plans: BillingPlan[];
    checkoutLoading: string | null;
    onCheckout: (planId: string) => void;
}

/**
 * The recurring-billing (automatische incasso) disclosure, shown above every
 * list of plans that leads to a Stripe checkout (BFSF-243).
 */
function RecurringNotice() {
    const { t } = useLicenseText();
    return (
        <div className={ALERT_WARNING}>
            <CreditCard className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <p className="m-0 text-[var(--ui-text)]">
                {t('billing.recurring_notice', 'This is a recurring subscription. Your selected payment method is charged automatically at the start of each billing period (automatische incasso) until you cancel.')}
            </p>
        </div>
    );
}

/** The plan's caps as small labels; unlimited (-1) and unset caps are left out. */
export function PlanCaps({ plan }: { plan: BillingPlan }) {
    const { t } = useLicenseText();
    return (
        <div className={cx('flex flex-wrap gap-x-4 gap-y-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
            {plan.max_users && plan.max_users !== -1 && <span>{t('admin_org.license_max_users', '{n} users', { n: plan.max_users })}</span>}
            {plan.max_agents && plan.max_agents !== -1 && <span>{t('admin_org.license_max_agents', '{n} agents', { n: plan.max_agents })}</span>}
            {plan.max_knowledge_sources && plan.max_knowledge_sources !== -1 && <span>{t('admin_org.license_max_kb', '{n} KB sources', { n: plan.max_knowledge_sources })}</span>}
        </div>
    );
}

function TrialBadge({ days }: { days: number }) {
    const { t } = useLicenseText();
    return (
        <span className={CHIP_SUCCESS}>
            {t('admin_org.license_free_trial_days', '{days}d free trial', { days })}
        </span>
    );
}

function CheckoutPlanCard({ plan, checkoutLoading, onCheckout }: Omit<CheckoutProps, 'plans'> & { plan: BillingPlan }) {
    const { t } = useLicenseText();
    const currencySymbol = planCurrencySymbol(plan.currency);
    return (
        <div className={PLAN_CARD}>
            <div className="flex items-center justify-between">
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                        <h4 className={PLAN_NAME}>{plan.name}</h4>
                        {(plan.trial_days ?? 0) > 0 && <TrialBadge days={plan.trial_days as number} />}
                    </div>
                    {plan.description && <p className={PLAN_DESC}>{plan.description}</p>}
                    <PlanCaps plan={plan} />
                </div>
                <div className="flex items-center gap-3 ml-4">
                    <div className="text-right">
                        <div className={PLAN_PRICE}>{currencySymbol}{(plan.price as number).toFixed(2)}</div>
                        <div className={PLAN_INTERVAL}>/ {intervalLabel(t, plan.billing_interval)}</div>
                    </div>
                    <Button
                        variant="secondary"
                        icon={ArrowRight}
                        onClick={() => onCheckout(plan.id)}
                        busy={checkoutLoading === plan.id}
                        disabled={!plan.has_stripe_price}
                    >
                        {t('org.subscribe', 'Subscribe')}
                    </Button>
                </div>
            </div>
        </div>
    );
}

/** No subscription yet: the placeholder, and (cloud only) the plans to choose from. */
export function NoSubscriptionOffers({ isCloud, plans, checkoutLoading, onCheckout }: CheckoutProps & { isCloud: boolean }) {
    const { t } = useLicenseText();
    return (
        <div className="space-y-5">
            <div className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] p-6 text-center">
                <CreditCard className="mx-auto mb-3 size-8 text-[var(--ui-text-subtle)]" strokeWidth={1.75} aria-hidden="true" />
                <p className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD)}>{t('org.no_license')}</p>
                <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('org.no_license_desc')}</p>
            </div>

            {/* Available plans from Stripe — cloud only; self-hosted uses license keys */}
            {isCloud && plans.length > 0 ? (
                <div>
                    <h3 className={cx(SECTION_HEADING, 'mb-3 flex items-center gap-2')}>
                        <Zap className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                        {t('org.choose_plan', 'Choose a Plan')}
                    </h3>
                    <div className="mb-3"><RecurringNotice /></div>
                    <div className="grid gap-3">
                        {plans.map(plan => (
                            <CheckoutPlanCard key={plan.id} plan={plan} checkoutLoading={checkoutLoading} onCheckout={onCheckout} />
                        ))}
                    </div>
                </div>
            ) : isCloud ? (
                <div className={cx(PLAN_BOX, 'text-center')}>
                    <p className={cx('m-0 text-[var(--ui-text)]', TEXT_MD)}>{t('org.no_plans_configured', 'No plans are available right now.')}</p>
                    <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('org.contact_for_plan', 'Reach out to')} <a href="mailto:info@beeflow.nl" className="text-[var(--ui-text)] underline underline-offset-2 hover:no-underline">info@beeflow.nl</a> {t('org.to_get_started', 'to get started.')}
                    </p>
                </div>
            ) : null}
        </div>
    );
}

function PaidUpgradePlanCard({ plan, checkoutLoading, onCheckout }: Omit<CheckoutProps, 'plans'> & { plan: BillingPlan }) {
    const { t } = useLicenseText();
    const sym = planCurrencySymbol(plan.currency);
    return (
        <div className={PLAN_CARD}>
            <div className="flex items-center justify-between">
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                        <h4 className={PLAN_NAME}>{plan.name}</h4>
                        {(plan.trial_days ?? 0) > 0 && <TrialBadge days={plan.trial_days as number} />}
                    </div>
                    {plan.description && <p className={PLAN_DESC}>{plan.description}</p>}
                </div>
                <div className="flex items-center gap-3 ml-4">
                    <div className="text-right">
                        <div className={PLAN_PRICE}>{sym}{Number(plan.price).toFixed(2)}</div>
                        <div className={PLAN_INTERVAL}>/ {intervalLabel(t, plan.billing_interval)}{plan.per_seat ? ` ${t('org.per_seat', '/ seat')}` : ''}</div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                        <Button variant="secondary" icon={ArrowRight} onClick={() => onCheckout(plan.id)} busy={checkoutLoading === plan.id}>
                            {t('org.subscribe', 'Subscribe')}
                        </Button>
                        {/* BFSF-243: recurring-billing disclosure right at the CTA */}
                        <span className={CHIP_WARNING}>
                            {t('billing.recurring_badge', 'Recurring · automatische incasso')}
                        </span>
                    </div>
                </div>
            </div>
        </div>
    );
}

/**
 * Subscribe-to-paid section for orgs on a free/manual (non-Stripe) plan.
 * Routes through Stripe Checkout, which establishes the stripe_subscription_id
 * so upgrades/downgrades/billing work after.
 */
export function UpgradeToPaidOffers({ plans, checkoutLoading, onCheckout }: CheckoutProps) {
    const { t } = useLicenseText();
    return (
        <div className="space-y-3">
            <div className="flex items-center gap-2">
                <Zap className="size-4 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <h3 className={SECTION_HEADING}>{t('org.upgrade_to_paid', 'Upgrade to a paid plan')}</h3>
            </div>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('org.upgrade_to_paid_hint', "You're on a free plan. Subscribe to unlock higher usage and more features — you'll be taken to secure Stripe checkout.")}
            </p>
            {/* BFSF-243: recurring-billing (automatische incasso) disclosure */}
            <RecurringNotice />
            <div className="grid gap-3">
                {plans.map(plan => (
                    <PaidUpgradePlanCard key={plan.id} plan={plan} checkoutLoading={checkoutLoading} onCheckout={onCheckout} />
                ))}
            </div>
        </div>
    );
}
