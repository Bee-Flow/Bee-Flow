import { useId, useState } from 'react';
import { useEntitlements } from '../licensing/EntitlementsContext';
import { useTranslation } from '@/hooks/useTranslation';
import type { ConfirmView, SchedulePart } from './coworkConfirmModel';
import { CARD_INSET, META } from './coworkUi';

/** A test of a plan and approval of every later message are separate capabilities. */
export function useCanReviewMessages(steps: boolean) {
    const rights = useEntitlements();
    return steps && !rights.loading && !rights.error && !rights.degraded && rights.can('approvals');
}

// The exact instant behind “now” advances on each render. Consent is for the choice, not a millisecond.
function scheduleScope(schedule?: SchedulePart | null) {
    return schedule?.startNow ? 'now' : schedule?.repeatInterval === 'hourly' ? 'hourly' : schedule;
}

function isPending(view: ConfirmView) {
    return !!view.addressDraft?.trim() || (!!view.mail && !view.mail.selected);
}

function useScopedConsent(scope: string) {
    const [previous, setPrevious] = useState(scope);
    const [accepted, setAccepted] = useState('');
    if (previous !== scope) {
        setPrevious(scope);
        setAccepted('');
    }
    return [accepted, setAccepted] as const;
}

function UnknownAccess({ unavailable, retry }: { unavailable: boolean; retry: () => void }) {
    const { t } = useTranslation();
    return <div role="status" className={META}>
        {unavailable ? <>
            {t('cowork_guide.unavailable', 'Bee could not check whether you can test this assignment or approve messages. Try again before starting.')}
            <button type="button" className="ms-2 min-h-9 underline" onClick={retry}>{t('cowork_task.retry', 'Try again')}</button>
        </> : t('cowork_guide.checking', 'Checking whether you can test and approve…')}
    </div>;
}

/** Consent applies only to these recipients and instructions. Editing them requires a fresh decision. */
export function useDeliveryReview(view: ConfirmView, steps: boolean, schedule?: SchedulePart | null) {
    const { t } = useTranslation();
    const id = useId();
    const rights = useEntitlements();
    const canAsk = useCanReviewMessages(steps);
    const unavailable = !!(rights.error || rights.degraded);
    const unknown = rights.loading || unavailable;
    const pending = isPending(view);
    const automatic = view.sendsToOthers && !unknown && !canAsk && !pending;
    const scope = automatic ? JSON.stringify([view.recipients, view.payload, view.apps, steps, scheduleScope(schedule)]) : '';
    const [accepted, setAccepted] = useScopedConsent(scope);
    const blocked = pending || unknown || (automatic && accepted !== scope);
    const label = t('cowork_guide.allow_send', 'Allow Bee to send to {who} without asking me each time', { who: view.recipients.others.join(', ') });
    const confirmation = unknown ? <UnknownAccess unavailable={unavailable} retry={rights.reload} /> : automatic ? (
        <label htmlFor={id} aria-label={label} className={`${CARD_INSET} flex cursor-pointer items-start gap-3 p-3 text-left text-[14px] leading-5`}>
            <input id={id} type="checkbox" className="mt-0.5 size-4 shrink-0" checked={!blocked} onChange={event => setAccepted(event.target.checked ? scope : '')} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
                <strong className="font-semibold">{label}</strong>
                <span className={`block ${META}`}>{steps
                    ? t('cowork_guide.plan_only', 'You can review the steps once after the test. This workspace has no approval for individual messages.')
                    : t('cowork_guide.send_live', 'Messages can go out as soon as the assignment runs. Remove the recipients to keep the result here.')}</span>
            </span>
        </label>
    ) : null;
    return { canAsk, blocked, confirmation, reviewed: canAsk ? view : { ...view, showFirst: false } };
}
