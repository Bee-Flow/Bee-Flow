/**
 * Step 2 of "New assignment" (./NewAssignment.tsx): Bee says back, in plain words, what it understood: what it will do,
 * when, what it reads, and what it sends or changes. Anything that goes to someone else is under "Needs your approval
 * each time", on by default. Every row can be changed here before the test; the words come from the same model as
 * Cowork's confirmation (../coworkConfirmModel.ts), so what is tested is what was shown.
 */
import { useId } from 'react';
import { Button } from '@/ui/Button';
import { useTranslation } from '@/hooks/useTranslation';
import type { CoworkPayload } from '@/api/cowork.types';
import { AddAddress, UsesRow } from '../CoworkConfirmRows';
import { useCanReviewMessages } from '../useDeliveryReview';
import { ScheduleFields, useScheduleInput } from '../CoworkScheduleQuestion';
import { MailSource, mailOutcome } from '../MailSource';
import FirstRun from '../FirstRun';
import {
    dayWords, hasTimeOfDay, isClockPayload, type scheduleInputs, timeOf, withoutRecipient,
    type ConfirmChoices, type ConfirmView,
} from '../coworkConfirmModel';
import { FIELD, LINK, MUTED, PANEL } from './assignmentUi';
import { Summary } from '@/ui/Summary';

export interface AssignmentReviewProps {
    view: ConfirmView;
    /** It gets fixed steps (the organisation has them): only then can a message wait for approval. */
    steps: boolean;
    /** The sentence does not say when: the When row asks. */
    asksWhen: boolean;
    known: ReturnType<typeof scheduleInputs>;
    editing: boolean;
    onEditing: (value: boolean) => void;
    /** The sentence asks for a result for someone, without saying for whom. */
    asksRecipient: boolean;
    catalogue: ReadonlyArray<{ id: string; label: string }>;
    onChoose: (change: Partial<ConfirmChoices>) => void;
    /** Back to the description. */
    onEditDescription: () => void;
    /** The description could not be read: what is open here is asked, and nothing is said to be missing in it. Read it again. */
    unread?: { busy: boolean; onRetry: () => void };
}

function ChangeSchedule({ payload, known, asksWhen, unread, onChoose, onEditing }: Pick<AssignmentReviewProps, 'known' | 'asksWhen' | 'unread' | 'onChoose' | 'onEditing'> & { payload: CoworkPayload }) {
    const { t } = useTranslation();
    const input = useScheduleInput({ payload, ...known, change: !asksWhen });
    const schedule = input.answer();
    return <div className="grid gap-2">
        {asksWhen && <span className={MUTED}>{unread
            ? t('cowork_home_flow.review.unread_when', 'Bee could not read when. Choose it here.')
            : t('cowork_guide.choose_when', 'Choose when Bee should do this.')}</span>}
        <div className="flex flex-wrap items-end gap-2"><ScheduleFields input={input} /></div>
        <FirstRun schedule={schedule} />
        <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={!schedule} onClick={() => {
                const answer = input.answer();
                if (answer) { onChoose({ schedule: answer }); onEditing(false); }
            }}>{t('assignments.review.done', 'Done')}</Button>
            {!asksWhen && <button type="button" className={LINK} onClick={() => onEditing(false)}>{t('assignments.cancel', 'Cancel')}</button>}
        </div>
    </div>;
}

function WhenRow(props: AssignmentReviewProps) {
    const { t, locale } = useTranslation();
    const { payload } = props.view;
    if (!isClockPayload(payload)) return <><span>{dayWords(payload, t)}</span><MailSource view={props.view} onChoose={props.onChoose} /></>;
    if (props.editing || props.asksWhen) return <ChangeSchedule {...props} payload={payload} />;
    const saysTime = hasTimeOfDay(payload) && !payload.startNow;
    return <>
        <span className="flex flex-wrap items-center gap-2">
            <span data-testid="assignment-review-when">{dayWords(payload, t, undefined, locale)}{saysTime ? ` ${t('assignments.when.at', 'at {time}', { time: timeOf(payload) })}` : ''}</span>
            <button type="button" className={LINK} onClick={() => props.onEditing(true)}>{t('assignments.review.change', 'Change')}</button>
        </span>
        <FirstRun schedule={payload} />
    </>;
}

function ReadsRow({ view, catalogue }: Pick<AssignmentReviewProps, 'view' | 'catalogue'>) {
    const { t } = useTranslation();
    if (view.apps === null) return <span>{t('cowork_guide.connected', 'Bee chooses from the apps you connected.')}</span>;
    if (view.apps.length === 0) return <span>{t('assignments.review.reads_nothing', 'Nothing outside Bee Flow: only what you wrote here.')}</span>;
    const names = view.apps.map((id) => catalogue.find((a) => a.id === id)?.label ?? id);
    return <span data-testid="assignment-review-reads">{names.join(', ')}</span>;
}

function SendsRow({ view, steps, asksRecipient, unread, onChoose }: Pick<AssignmentReviewProps, 'view' | 'steps' | 'asksRecipient' | 'unread' | 'onChoose'>) {
    const { t } = useTranslation();
    const approvalId = useId();
    const canAsk = useCanReviewMessages(steps);
    const { payload, recipients } = view;
    if (!isClockPayload(payload)) return <span>{mailOutcome(payload, t)}</span>;
    if (!view.deliveryRequested && !unread) return <span>{t('cowork_home_flow.readback.result_here', 'You find it here, in the assignment.')}</span>;
    const names = [...(recipients.me ? [t('assignments.review.you', 'You')] : []), ...recipients.others];
    return (
        <div className="flex flex-col gap-2">
            {unread && !view.deliveryRequested && <span className={MUTED}>{t('cowork_home_flow.review.unread_who', 'Bee could not read who gets the result. Choose it here, or leave it: you then find it in this assignment.')}</span>}
            {asksRecipient && <span className={MUTED}>{t('assignments.review.ask_recipient', 'Who should get the result?')}</span>}
            {names.length > 0 && <span data-testid="assignment-review-sends">{t('assignments.review.sends_to', 'Sends the result to {who}', { who: names.join(', ') })}</span>}
            <span className="flex flex-wrap gap-2">
                {!recipients.me && <Button size="sm" variant="secondary" onClick={() => onChoose({ recipients: { ...recipients, me: true } })}>{t('assignments.review.add_me', 'Send it to me')}</Button>}
                {recipients.others.map((address) => (
                    <Button key={address} size="sm" variant="ghost" onClick={() => onChoose({ recipients: withoutRecipient(recipients, address) })}
                        aria-label={t('assignments.review.remove_address', 'Remove {address}', { address })}>{address} ×</Button>
                ))}
            </span>
            <AddAddress view={view} onChoose={onChoose} t={t} />
            {view.sendsToOthers && canAsk && (
                <span className="flex items-start gap-2">
                    <input id={approvalId} type="checkbox" className="mt-1" checked={view.showFirst} onChange={(e) => onChoose({ showFirst: e.target.checked })}
                        aria-describedby={`${approvalId}-hint`} data-testid="assignment-review-approval" />
                    <span>
                        <label htmlFor={approvalId} className="font-medium">{t('assignments.review.approval', 'Needs your approval each time')}</label>
                        <span id={`${approvalId}-hint`} className={`block ${MUTED}`}>{t('cowork_home_flow.review.approval_hint', 'Bee shows you each message before it goes to someone else, under Needs you.')}</span>
                    </span>
                </span>
            )}
        </div>
    );
}

const LABEL = 'text-[var(--ui-text-muted)] text-[length:var(--ui-text-sm)] sm:pt-2';
const VALUE = 'm-0 mb-3 min-w-0 text-[var(--ui-text)] sm:mb-0';

export default function AssignmentReview(props: AssignmentReviewProps) {
    const { t } = useTranslation();
    const { view, unread, onChoose } = props;
    const nameId = useId();
    return (
        <section className={`${PANEL} p-4 sm:p-6`} aria-labelledby="assignment-review-heading" data-testid="assignment-review" data-tour="cowork-options">
            <h2 id="assignment-review-heading" tabIndex={-1} className="m-0 mb-1 text-[length:var(--ui-text-lg)] font-semibold outline-none">
                {unread ? t('cowork_home_flow.review.unread_heading', 'Fill in the rest yourself') : t('assignments.review.heading', 'This is what Bee will do')}
            </h2>
            {unread ? (
                <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2" role="status" data-testid="assignment-review-unread">
                    <p className={`m-0 ${MUTED}`}>{t('cowork_home_flow.review.unread', 'Bee could not read your description just now. Fill in what is open here, or try again.')}</p>
                    <Button size="sm" variant="secondary" busy={unread.busy} onClick={unread.onRetry}>{t('cowork_task.retry', 'Try again')}</Button>
                </div>
            ) : <p className={`${MUTED} mb-4`}>{t('cowork_guide.review', 'Check what Bee will do, when it starts and who will receive the result.')}</p>}
            <dl className="m-0 grid grid-cols-1 items-start gap-x-6 gap-y-1 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-y-4">
                <dt className={LABEL}><label htmlFor={nameId}>{t('assignments.review.name', 'Name')}</label></dt>
                <dd className={VALUE}><input id={nameId} type="text" maxLength={500} className={FIELD} value={view.title} onChange={(e) => onChoose({ title: e.target.value })} data-testid="assignment-review-name" /></dd>
                <dt className={LABEL}>{t('assignments.review.what', 'What Bee does')}</dt>
                <dd className={VALUE}>
                    <span className="block whitespace-pre-wrap break-words">{view.payload.prompt}</span>
                    <button type="button" className={`${LINK} mt-1`} onClick={props.onEditDescription}>{t('assignments.review.edit_description', 'Change the description')}</button>
                </dd>
                <dt className={LABEL}>{t('assignments.when.label', 'When')}</dt>
                <dd className={VALUE}><WhenRow {...props} /></dd>
                <dt className={LABEL}>{t('assignments.review.reads', 'What it reads')}</dt>
                <dd className={VALUE}>
                    <ReadsRow view={view} catalogue={props.catalogue} />
                    <details className="mt-2">
                        <Summary className={LINK}>{t('assignments.review.change_apps', 'Change the apps')}</Summary>
                        <div className="mt-2"><UsesRow view={view} onChoose={onChoose} t={t} catalogue={props.catalogue} /></div>
                    </details>
                </dd>
                <dt className={LABEL}>{t('assignments.review.sends', 'What it sends or changes')}</dt>
                <dd className={VALUE}><SendsRow view={view} steps={props.steps} asksRecipient={props.asksRecipient} unread={props.unread} onChoose={onChoose} /></dd>
            </dl>
            <p className={`${MUTED} mt-4`}>
                {props.steps
                    ? t('assignments.review.how_steps', 'Next, Bee sets up the steps and tests them once on your real data. Nothing is sent or changed during the test.')
                    : t('cowork_guide.before_start', 'Review the details now. You decide on the next screen whether to start the assignment.')}
            </p>
        </section>
    );
}
