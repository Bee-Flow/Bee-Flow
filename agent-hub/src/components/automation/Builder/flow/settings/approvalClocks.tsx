import { useId } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { approvalDeadlineLabel } from '../timeSummary';
import { controlSurfaceClass, FormRow } from './formPrimitives';
import { DirectoryOptions } from './approvalStages';
import { seatFromSelectValue, seatSelectValue } from './approvalTypes';
import type { ApprovalDirectory, ApprovalDraft, SetDraft } from './approvalTypes';

/**
 * How long an approval may sit before the run is closed as expired.
 *
 * Offered as choices rather than a number box because "how long should a person
 * have?" is a business decision with a handful of sensible answers, not an
 * arithmetic one — and because the two ends of the range are the ones that
 * matter: a same-day gate, and no deadline at all. `0` is a real value here,
 * not an empty one: the engine reads it as "never expire".
 *
 * The bound (720h / 30 days) mirrors the engine's own ceiling, so a choice
 * offered here is always a choice the run will honour.
 */
const APPROVAL_DEADLINE_CHOICES = [4, 24, 72, 168, 336, 720, 0];
const APPROVAL_CLOCK_CHOICES = [1, 4, 24, 48, 72, 168];

function includeStored(values: number[], current: number) {
    return !Number.isFinite(current) || current <= 0 || values.includes(current)
        ? values : [...values, current];
}

function clockSettings(draft: ApprovalDraft, showEscalation: boolean) {
    const deadline = Number(draft.expiresInHours);
    const hours = Number.isFinite(deadline) && deadline >= 0 ? deadline : 168;
    const before = (delay: number) => !hours || delay < hours;
    const delays = APPROVAL_CLOCK_CHOICES.filter(before);
    const reminder = Number(draft.remindAfterHours || 0);
    const escalation = showEscalation && !!(draft.escalateTo?.userId || draft.escalateTo?.groupId);
    const nextDelay = delays.filter(h => h <= 24).at(-1);
    const escalationHours = escalation ? Number(draft.escalateAfterHours || nextDelay || 24) : 0;
    return {
        hours, deadlines: includeStored(APPROVAL_DEADLINE_CHOICES, hours), nextDelay,
        reminder, reminders: includeStored(delays, reminder), badReminder: !!reminder && !before(reminder),
        escalation, escalationHours, escalations: includeStored(delays, escalationHours),
        badEscalation: escalation && !before(escalationHours),
    };
}

interface ApprovalClocksProps {
    draft: ApprovalDraft;
    set: SetDraft;
    directory: ApprovalDirectory | null;
    /** Escalation is a legacy-mode field: not offered with stages or an approver panel. */
    showEscalation: boolean;
}

type EscalationProps = Omit<ApprovalClocksProps, 'showEscalation'> & {
    clock: ReturnType<typeof clockSettings>;
    message: string;
};

function EscalationFields({ draft, set, directory, clock, message }: EscalationProps) {
    const { t } = useTranslation();
    return (
        <FormRow
            label={t('automations.approval_editors.escalate_to', 'Escalate to')}
            hint={t('automations.approval_editors.if_nobody_decides_this_person_or', 'If nobody decides, this person or group ALSO gains the right to decide — the original approver keeps theirs.')}
        >
            <div className="flex flex-wrap items-center gap-2">
                <select
                    value={seatSelectValue(draft.escalateTo)}
                    disabled={!clock.escalation && !clock.nextDelay}
                    onChange={(e) => {
                        const v = e.target.value;
                        if (!v) { set('escalateTo', null); set('escalateAfterHours', ''); return; }
                        set('escalateTo', seatFromSelectValue(v));
                        if (!draft.escalateAfterHours && clock.nextDelay) set('escalateAfterHours', clock.nextDelay);
                    }}
                    className={controlSurfaceClass('px-2 py-1.5 text-sm min-w-0 flex-1')}
                    aria-label={t('automations.approval_editors.escalate_to', 'Escalate to')}
                >
                    <option value="">{t('automations.approval_editors.no_escalation', 'No escalation')}</option>
                    <DirectoryOptions directory={directory} />
                </select>
                {clock.escalation && (
                    <select
                        value={String(clock.escalationHours)}
                        aria-invalid={clock.badEscalation || undefined}
                        aria-describedby={clock.badEscalation ? message : undefined}
                        onChange={(e) => set('escalateAfterHours', Number(e.target.value))}
                        className={controlSurfaceClass('px-2 py-1.5 text-sm')}
                        aria-label={t('automations.approval_editors.escalation_delay', 'Escalation delay')}
                    >
                        {clock.escalations.map(h => (
                            <option key={h} value={h} disabled={clock.badEscalation && h === clock.escalationHours}>
                                {t('automations.approval_editors.after_duration', 'after {duration}', { duration: approvalDeadlineLabel(h, t) })}
                            </option>
                        ))}
                    </select>
                )}
            </div>
        </FormRow>
    );
}

/** The three clocks of an approval: the deadline, the reminder and the escalation. */
export function ApprovalClockFields({ draft, set, directory, showEscalation }: ApprovalClocksProps) {
    const { t } = useTranslation();
    const message = useId();
    const clock = clockSettings(draft, showEscalation);
    return (
        <>
            <FormRow
                label={t('automations.approval_editors.decide_within', 'Decide within')}
                hint={t('automations.approval_editors.deadline_hint', 'The run expires if nobody decides in time. Choose “No deadline” to keep waiting.')}
            >
                <select
                    value={String(clock.hours)}
                    onChange={(e) => set('expiresInHours', Number(e.target.value))}
                    className={controlSurfaceClass('px-2 py-1.5 text-sm')}
                    aria-label={t('automations.approval_editors.approval_deadline', 'Approval deadline')}
                >
                    {clock.deadlines.map(h => <option key={h} value={h}>{approvalDeadlineLabel(h, t)}</option>)}
                </select>
            </FormRow>
            <FormRow
                label={t('automations.approval_editors.remind_after', 'Remind after')}
                hint={t('automations.approval_editors.nudge_the_approver_again_if_nobody', 'Nudge the approver again if nobody has decided by then. Must be earlier than the deadline.')}
            >
                <select
                    value={String(clock.reminder || '')}
                    aria-invalid={clock.badReminder || undefined}
                    aria-describedby={clock.badReminder ? message : undefined}
                    onChange={(e) => set('remindAfterHours', e.target.value ? Number(e.target.value) : '')}
                    className={controlSurfaceClass('px-2 py-1.5 text-sm')}
                    aria-label={t('automations.approval_editors.reminder_delay', 'Reminder delay')}
                >
                    <option value="">{t('automations.approval_editors.no_reminder', 'No reminder')}</option>
                    {clock.reminders.map(h => (
                        <option key={h} value={h} disabled={clock.badReminder && h === clock.reminder}>{approvalDeadlineLabel(h, t)}</option>
                    ))}
                </select>
            </FormRow>
            {showEscalation && (
                <EscalationFields draft={draft} set={set} directory={directory} clock={clock} message={message} />
            )}
            {(clock.badReminder || clock.badEscalation) && (
                <p id={message} role="status" className="text-xs text-[var(--warning-ink)]">
                    {t('automations.approval_editors.before_deadline', 'Choose an earlier time or extend the deadline. A reminder or escalation cannot fire after the approval expires.')}
                </p>
            )}
            {!clock.nextDelay && (
                <p className="text-xs text-[var(--text-secondary)]">
                    {t('automations.approval_editors.short_deadline', 'Reminders and escalations need a deadline longer than one hour.')}
                </p>
            )}
        </>
    );
}
