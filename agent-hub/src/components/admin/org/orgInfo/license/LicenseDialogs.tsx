import { intervalLabel, planCurrencySymbol, useLicenseText } from './licenseShared';
import type { BillingPlan, ChangePreview } from './licenseShared';
import type { OrgSubscriptionState } from './useOrgSubscription';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Dialog } from '@/ui/Dialog';

function PreviewRow({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex justify-between"><span className="text-[var(--ui-text-muted)]">{label}</span><span className="font-semibold text-[var(--ui-text)]">{value}</span></div>
    );
}

/** The cost lines: a tinted block inside the dialog, no second border. */
const PREVIEW_BOX = cx('space-y-2 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] p-4', TEXT_MD);

/** What the change costs today and from the next renewal on. */
function ChangeCostPreview({ target, preview }: { target: BillingPlan; preview: ChangePreview }) {
    const { t, fmtDate } = useLicenseText();
    const sym = planCurrencySymbol(preview.currency, 'EUR');
    const renewal = `${sym}${Number(preview.next_renewal_total || 0).toFixed(2)} / ${intervalLabel(t, target.billing_interval)}`;
    if (preview.direction === 'downgrade') {
        const date = preview.effective ? fmtDate(preview.effective) : t('org.period_end', 'the end of this period');
        return (
            <div className={PREVIEW_BOX}>
                <PreviewRow label={t('org.takes_effect', 'Takes effect')} value={date} />
                <PreviewRow label={t('org.charge_today', 'Charge today')} value={`${sym}0.00`} />
                <PreviewRow label={t('org.then', 'Then')} value={renewal} />
            </div>
        );
    }
    const charge = Number(preview.proration_amount || 0);
    return (
        <div className={PREVIEW_BOX}>
            <PreviewRow label={t('org.prorated_charge_today', 'Prorated charge today')} value={`${sym}${charge.toFixed(2)}`} />
            <PreviewRow label={t('org.then', 'Then')} value={renewal} />
            {preview.per_seat && (preview.seat_quantity ?? 0) > 0 && (
                <div className={cx('flex justify-between border-t border-[var(--ui-border)] pt-2 text-[var(--ui-text-muted)]', TEXT_SM)}><span>{preview.seat_quantity} {t('org.seats', 'seats')}</span><span>{t('org.billed_per_seat', 'billed per seat')}</span></div>
            )}
        </div>
    );
}

type ChangeDialogProps = Pick<OrgSubscriptionState, 'setChangeTarget' | 'setChangePreview' | 'changeBusy' | 'handleConfirmChange'> & {
    target: BillingPlan;
    preview: ChangePreview;
};

/**
 * Change-plan confirmation, through the kit's Dialog. Escape and Cancel close
 * it, but not while its request is in flight.
 */
export function ChangePlanDialog({ target, preview, setChangeTarget, setChangePreview, changeBusy, handleConfirmChange }: ChangeDialogProps) {
    const { t } = useLicenseText();
    const isDown = preview.direction === 'downgrade';
    const close = () => { setChangeTarget(null); setChangePreview(null); };
    return (
        <Dialog
            open
            onClose={() => { if (!changeBusy) close(); }}
            title={`${isDown ? t('org.confirm_downgrade', 'Confirm downgrade') : t('org.confirm_upgrade', 'Confirm upgrade')} — ${target.name ?? ''}`}
            cancelLabel={t('org.cancel', 'Cancel')}
            primary={{ label: t('org.confirm', 'Confirm'), onClick: () => { void handleConfirmChange(); }, busy: changeBusy }}
        >
            <ChangeCostPreview target={target} preview={preview} />
        </Dialog>
    );
}

type CancelDialogProps = Pick<OrgSubscriptionState, 'cancelBusy' | 'setShowCancelConfirm' | 'doCancelSubscription'>;

/** Cancel-subscription confirmation (in-app, not window.confirm). */
export function CancelSubscriptionDialog({ cancelBusy, setShowCancelConfirm, doCancelSubscription }: CancelDialogProps) {
    const { t } = useLicenseText();
    return (
        <Dialog
            open
            onClose={() => { if (!cancelBusy) setShowCancelConfirm(false); }}
            title={t('org.cancel_subscription', 'Cancel subscription')}
            cancelLabel={t('org.keep_subscription', 'Keep subscription')}
            primary={{ label: t('org.cancel_subscription_confirm', 'Cancel subscription'), onClick: () => { void doCancelSubscription(); }, busy: cancelBusy, tone: 'danger' }}
        >
            <p className="m-0 text-[var(--ui-text-muted)]">
                {t('org.cancel_confirm_body', 'Cancel your subscription at the end of the current billing period? You keep full access until then, and no further payments will be taken.')}
            </p>
        </Dialog>
    );
}
