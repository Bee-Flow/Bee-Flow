/**
 * The clocks every approval has (approvalEditors.jsx): the deadline, the
 * reminder, and the escalation — which a panel or a chain does not take.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { SelectField } from '@/features/flow-editor/components/fields';

import { chooseEscalation, deadlineChoices, delayChoices, directoryOptions, seatValue } from './approvalModel';
import { type RoundProps } from './ApprovalRound';
import { say } from '../declarative/runtime';
import { Note } from '../shared/Note';
import { Warn } from '../shared/Warn';

/** The deadline, the reminder and — for a single approver only — the escalation. */
export function ApprovalClocks({ draft, setMany, directory, disabled, escalation }: RoundProps & { escalation: boolean }) {
    const t = useTranslation();
    const { hours, choices } = deadlineChoices(draft.expiresInHours);
    const reminder = delayChoices(hours, draft.remindAfterHours);
    const escalateTo = seatValue(draft.escalateTo);
    const delay = draft.escalateAfterHours || reminder.nextDelay || 24;
    const escalationTimes = delayChoices(hours, delay);
    const options = (times: typeof reminder, after = false) => times.choices.map(({ value, label }) => ({
        value: String(value),
        disabled: hours > 0 && value >= hours,
        label: after ? t('automations.approval_editors.after_duration', 'after {duration}', { duration: say(t, label) }) : say(t, label),
    }));
    return (
        <>
            <SelectField
                label={t('automations.approval_editors.decide_within', 'Decide within')}
                hint={t('automations.approval_editors.deadline_hint', 'The run expires if nobody decides in time. Choose “No deadline” to keep waiting.')}
                value={String(hours)}
                options={choices.map((c) => ({ value: String(c.value), label: say(t, c.label) }))}
                onChange={(v) => setMany({ expiresInHours: Number(v) })}
                disabled={disabled}
                testID="approval-deadline"
            />
            <SelectField
                label={t('automations.approval_editors.remind_after', 'Remind after')}
                hint={t('automations.approval_editors.nudge_the_approver_again_if_nobody', 'Nudge the approver again if nobody has decided by then. Must be earlier than the deadline.')}
                value={String(draft.remindAfterHours || '')}
                options={[{ value: '', label: t('automations.approval_editors.no_reminder', 'No reminder') }, ...options(reminder)]}
                testID="approval-reminder"
                onChange={(v) => setMany({ remindAfterHours: v ? Number(v) : '' })}
                disabled={disabled}
            />
            {escalation ? (
                <>
                    <SelectField
                        label={t('automations.approval_editors.escalate_to', 'Escalate to')}
                        hint={t('automations.approval_editors.if_nobody_decides_this_person_or', 'If nobody decides, this person or group ALSO gains the right to decide — the original approver keeps theirs.')}
                        value={escalateTo}
                        options={[{ value: '', label: t('automations.approval_editors.no_escalation', 'No escalation') }, ...directoryOptions(directory, t('mobile.flow.approval.groups', 'Groups'))]}
                        onChange={(v) => setMany(chooseEscalation(draft, v))}
                        disabled={disabled || (!escalateTo && !reminder.nextDelay)}
                    />
                    {escalateTo ? (
                        <SelectField
                            label={t('automations.approval_editors.escalation_delay', 'Escalation delay')}
                            value={String(delay)}
                            options={options(escalationTimes, true)}
                            onChange={(v) => setMany({ escalateAfterHours: Number(v) })}
                            disabled={disabled}
                        />
                    ) : null}
                </>
            ) : null}
            {reminder.invalid || (escalation && escalateTo && escalationTimes.invalid) ? (
                <Warn>{t('automations.approval_editors.before_deadline', 'Choose an earlier time or extend the deadline. A reminder or escalation cannot fire after the approval expires.')}</Warn>
            ) : null}
            {!reminder.nextDelay ? <Note>{t('automations.approval_editors.short_deadline', 'Reminders and escalations need a deadline longer than one hour.')}</Note> : null}
        </>
    );
}
