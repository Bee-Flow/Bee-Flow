import { AlertTriangle, Clock, Loader2, Shield, Sparkles, X } from 'lucide-react';
import { useLicenseText } from './licenseShared';
import type { OrgSubscription, SubMessage } from './licenseShared';
import { ALERT_ERROR, ALERT_INFO, ALERT_SUCCESS, ALERT_WARNING } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';

/** The notices on this page: the shared alert recipes, at the page's own padding. */
const NOTICE = 'px-4 py-3 items-center gap-3';
/** A notice's first line and the muted line under it. */
const NOTICE_TITLE = cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD);
const NOTICE_TEXT = cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM);

/**
 * Subscription action result (upgrade/downgrade/cancel/checkout, and the
 * Stripe checkout return) — rendered inline, never in the org-info save bar,
 * and kept until dismissed.
 */
export function SubMessageBanner({ message, onDismiss }: { message: SubMessage; onDismiss: () => void }) {
    const { t } = useLicenseText();
    return (
        <div
            role={message.type === 'success' ? 'status' : 'alert'}
            className={cx(message.type === 'success' ? ALERT_SUCCESS : ALERT_ERROR, NOTICE, 'py-2 font-medium')}
        >
            <span aria-hidden="true">{message.type === 'success' ? '✓' : '⚠'}</span>
            <span className="flex-1">{message.text}</span>
            <IconButton icon={X} size="sm" label={t('common.dismiss', 'Dismiss')} onClick={onDismiss} />
        </div>
    );
}

/**
 * Server-wide licence in effect: the whole install runs at the licence tier,
 * so this org needs no Stripe subscription. The cloud subscription dashboard
 * is hidden and this read-only note shows instead.
 */
export function ServerOverrideNotice() {
    const { t } = useLicenseText();
    return (
        <div className={cx(ALERT_INFO, 'gap-3 px-4 py-3')}>
            <Shield className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
            <div className="text-[var(--ui-text-muted)]">
                <div className={cx('mb-0.5 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                    {t('license.server_override_title', 'Tier is managed server-wide')}
                </div>
                <div>
                    {t('org.server_license_no_subscription',
                       'This installation is covered by a server-wide licence, so your organisation does not need a subscription. Usage and billing are managed by the platform operator.')}
                </div>
            </div>
        </div>
    );
}

/** Post-checkout settling spinner, while the polling loop waits for the subscription to activate. */
export function CheckoutSettlingNotice() {
    const { t } = useLicenseText();
    return (
        <div className={`${ALERT_INFO} ${NOTICE}`}>
            <Loader2 className="size-4 shrink-0 animate-spin text-[var(--ui-text-muted)]" aria-hidden="true" />
            <div className="flex-1 min-w-0">
                <p className={NOTICE_TITLE}>
                    {t('org.activating_subscription', 'Activating your subscription…')}
                </p>
                <p className={NOTICE_TEXT}>
                    {t('org.activating_subscription_hint', 'Payment received — confirming with Stripe.')}
                </p>
            </div>
        </div>
    );
}

interface UndoBannerProps {
    sub: OrgSubscription;
    busy: boolean;
    onUndo: () => void;
}

/**
 * Scheduled-downgrade banner. The org keeps its current (higher) plan until
 * pending_plan_effective, then the schedule flips it down. Undo releases the
 * Stripe schedule.
 */
export function ScheduledDowngradeBanner({ sub, busy, onUndo }: UndoBannerProps) {
    const { t, fmtDate } = useLicenseText();
    return (
        <div className={`${ALERT_INFO} ${NOTICE}`}>
            <Clock className="size-4 shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
            <div className="flex-1 min-w-0">
                <p className={NOTICE_TITLE}>
                    {t('org.downgrade_scheduled', 'Downgrade to')} {sub.pending_plan_name || t('org.a_lower_plan', 'a lower plan')} {t('org.downgrade_scheduled_on', 'on')} {sub.pending_plan_effective ? fmtDate(sub.pending_plan_effective) : t('org.period_end', 'the end of this period')}.
                </p>
                <p className={NOTICE_TEXT}>
                    {t('org.downgrade_keeps_access', 'You keep your current plan until then.')}
                </p>
            </div>
            <Button variant="secondary" size="sm" onClick={onUndo} busy={busy}>
                {t('org.keep_current_plan', 'Keep current plan')}
            </Button>
        </div>
    );
}

/**
 * Scheduled-cancel banner, shown when Stripe (or this user) has set
 * cancel_at_period_end. The org keeps access until cancel_at; Reactivate
 * clears the flag.
 */
export function ScheduledCancelBanner({ sub, busy, onUndo }: UndoBannerProps) {
    const { t, fmtDate } = useLicenseText();
    return (
        <div className={`${ALERT_WARNING} ${NOTICE}`}>
            <AlertTriangle className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <div className="flex-1 min-w-0">
                <p className={NOTICE_TITLE}>
                    {t('org.cancel_scheduled', 'Subscription cancels on')} {sub.cancel_at ? fmtDate(sub.cancel_at) : t('org.period_end', 'the end of this period')}.
                </p>
                <p className={NOTICE_TEXT}>
                    {t('org.cancel_keeps_access', 'You keep access until that date.')}
                </p>
            </div>
            <Button variant="secondary" size="sm" onClick={onUndo} busy={busy}>
                {t('org.keep_subscription', 'Keep subscription')}
            </Button>
        </div>
    );
}

/** A paying sub with no plan to change to (and nothing pending). */
export function HighestPlanNotice() {
    const { t } = useLicenseText();
    return (
        <div className={cx('rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] px-4 py-3 text-[var(--ui-text-muted)]', TEXT_SM)}>
            {t('org.on_highest_plan', "You're on the highest plan — contact")} <a href="mailto:info@beeflow.nl" className="text-[var(--ui-text)] underline underline-offset-2 hover:no-underline">info@beeflow.nl</a> {t('org.for_custom_pricing', 'for custom pricing.')}
        </div>
    );
}

/**
 * Upgrade CTA — surfaces when AI usage cost approaches the plan cap. The
 * button opens the plan picker on this page; there is no other place an org
 * admin can change plan, so without one there is no button.
 */
export function UsageUpgradeCta({ pct, onUpgrade }: { pct: number; onUpgrade: (() => void) | null }) {
    const { t } = useLicenseText();
    return (
        <div className={`${ALERT_WARNING} ${NOTICE}`}>
            <Sparkles className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <div className="flex-1 min-w-0">
                <p className={NOTICE_TITLE}>
                    {t('admin_org.license_budget_used', "You've used {pct}% of your AI usage budget this period.", { pct })}
                </p>
                <p className={NOTICE_TEXT}>{t('admin_org.license_upgrade_hint', 'Upgrade to a higher plan for more AI usage.')}</p>
            </div>
            {onUpgrade && (
                <Button variant="primary" size="sm" onClick={onUpgrade}>
                    {t('admin_org.license_upgrade_plan', 'Upgrade plan')}
                </Button>
            )}
        </div>
    );
}
