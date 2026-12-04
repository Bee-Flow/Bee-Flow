import { AlertTriangle, BellRing, ChevronDown, ChevronRight, History } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { Button } from '@/ui/Button';
import { FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS, cx } from '@/ui/cx';
import { formatRelative } from './supportInboxLabels';
import type { SupportEvent, SupportMessage, SupportThread } from './SupportInboxPanel.types';

/** A notice strip across the thread: the Banner's soft tone, no border of its own but the divider under it. */
const NOTICE_WARNING = 'flex items-start gap-3 border-b border-[var(--ui-border)] bg-[var(--ui-warning-soft)] px-5 py-3 text-[var(--ui-text)]';

export function SupportFollowupBanner({ thread, onClear }: { thread: SupportThread; onClear: () => void }) {
    const { t } = useTranslation();
    if (!thread.followup_needed_at) return null;
    return (
        <div role="status" className={cx(NOTICE_WARNING, 'flex-wrap items-center justify-between sm:flex-nowrap')}>
            <div className={cx('flex min-w-0 items-start gap-2', TEXT_MD)}>
                <BellRing aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--ui-warning)]" />
                <span>
                    <strong className="font-medium">{t('support.support_inbox_needs_a_follow_up', 'Needs a follow-up.')}</strong> {thread.followup_reason}
                    <span className="text-[var(--ui-text-muted)]"> {t('support.support_inbox_the_customer_has_not_been_told', '— the customer has not been told.')}</span>
                </span>
            </div>
            <Button variant="secondary" size="sm" onClick={onClear}>
                {t('support.support_inbox_mark_followed_up', 'Mark followed up')}
            </Button>
        </div>
    );
}

export function SupportEmailFailureBanner({ messages }: { messages: SupportMessage[] }) {
    const { t } = useTranslation();
    const failed = messages.find(m => m.email_send_status && m.email_send_status.ok === false);
    if (!failed) return null;
    const err = failed.email_send_status?.error || t('support.inbox_unknown_error', 'Unknown error');
    return (
        <div role="status" className={NOTICE_WARNING}>
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--ui-warning)]" />
            <div className="min-w-0">
                <div className={cx('font-medium', TEXT_MD)}>{t('support.support_inbox_outbound_email_failed_for_one_of_the', 'Outbound email failed for one of the messages in this thread.')}</div>
                <div className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{err}</div>
                <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('support.support_inbox_check_admin_integrations_email_and', 'Check Admin dashboard → Whole server → Platform services → Email and confirm SMTP credentials are valid.')}</div>
            </div>
        </div>
    );
}

interface SupportActivityLogProps {
    activity: SupportEvent[];
    showActivity: boolean;
    setShowActivity: (update: (open: boolean) => boolean) => void;
}

export function SupportActivityLog({ activity, showActivity, setShowActivity }: SupportActivityLogProps) {
    const { t } = useTranslation();
    const Chevron = showActivity ? ChevronDown : ChevronRight;
    return (
        <div className="border-b border-[var(--ui-border)] px-4 py-1.5">
            <button
                type="button"
                aria-expanded={showActivity}
                onClick={() => setShowActivity(v => !v)}
                className={cx(
                    'inline-flex h-[var(--ui-height-control-sm)] items-center gap-1.5 rounded-[var(--ui-radius-md)] px-2 font-medium text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]',
                    TEXT_SM, FOCUS_RING,
                )}
            >
                <Chevron aria-hidden="true" className="size-4" />
                <History aria-hidden="true" className="size-4" /> {t('support.support_inbox_activity_log', 'Activity log')}
                {activity.length > 0 && (
                    <span className={cx('rounded-full bg-[var(--ui-bg-subtle)] px-1.5', TEXT_XS)}>{activity.length}</span>
                )}
            </button>
            {showActivity && (
                <div className={cx('mt-1 max-h-40 space-y-1 overflow-y-auto pb-2 pl-8 text-[var(--ui-text-muted)]', TEXT_XS)}>
                    {activity.length === 0 && <div>{t('support.support_inbox_no_events_recorded_yet', 'No events recorded yet.')}</div>}
                    {activity.map(ev => (
                        <div key={ev.id} className="flex items-baseline gap-2">
                            <span className="min-w-[84px] text-[var(--ui-text-subtle)]">{formatRelative(ev.created_at)}</span>
                            <span><strong className="font-medium text-[var(--ui-text)]">{ev.actor_kind}{ev.actor_user_id ? ` (${ev.actor_user_id.slice(0, 8)})` : ''}</strong> — {ev.action}{ev.payload && Object.keys(ev.payload).length ? `: ${JSON.stringify(ev.payload).slice(0, 120)}` : ''}</span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
