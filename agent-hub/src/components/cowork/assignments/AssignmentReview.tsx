/**
 * Step 2 of "New assignment" (./NewAssignment.tsx): Bee says back, in plain words, what it understood: what it will do,
 * when, what it reads, and what it sends or changes. Anything that goes to someone else is under "Needs your approval
 * each time", on by default. Every row can be changed here before the test; the words come from the same model as
 * Cowork's confirmation (../coworkConfirmModel.ts), so what is tested is what was shown.
 */
import { useId, useState } from 'react';
import { Button } from '@/ui/Button';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import type { CoworkPayload } from '@/api/cowork.types';
import CoworkTimeField from '../CoworkTimeField';
import { UsesRow } from '../CoworkConfirmRows';
import {
    dayWords, hasTimeOfDay, isAddress, isClockPayload, schedulePartOf, timeOf, WEEK_DAYS, withDay, withoutRecipient, withRecipient, withTime,
    type ConfirmChoices, type ConfirmView, type DayChoice,
} from '../coworkConfirmModel';
import { FIELD, LINK, MUTED, PANEL } from './assignmentUi';
import { Summary } from '@/ui/Summary';

export interface AssignmentReviewProps {
    view: ConfirmView;
    /** It gets fixed steps (the organisation has them): only then can a message wait for approval. */
    steps: boolean;
    /** The sentence does not say when: the When row asks. */
    asksWhen: boolean;
    /** The sentence asks for a result for someone, without saying for whom. */
    asksRecipient: boolean;
    catalogue: ReadonlyArray<{ id: string; label: string }>;
    onChoose: (change: Partial<ConfirmChoices>) => void;
    /** Back to the description. */
    onEditDescription: () => void;
    /** The description could not be read: what is open here is asked, and nothing is said to be missing in it. Read it again. */
    unread?: { busy: boolean; onRetry: () => void };
}

function dayChoiceOf(payload: CoworkPayload): DayChoice | '' {
    const days = payload.daysOfWeek ?? [];
    if (payload.repeatInterval === 'daily' && days.length === 0) return 'day';
    if (days.length === 5 && ['mon', 'tue', 'wed', 'thu', 'fri'].every((d) => days.includes(d))) return 'weekdays';
    if (payload.repeatInterval === 'weekly' && days.length === 1) return (WEEK_DAYS as readonly string[]).includes(days[0]) ? days[0] as DayChoice : '';
    if (!payload.repeatInterval && days.length === 0) return 'once';
    return '';
}

function dayOptions(t: TranslateFn, locale: string): Array<{ value: DayChoice; label: string }> {
    const monday = new Date(2024, 0, 1);
    const weekday = (i: number) => new Date(monday.getFullYear(), 0, 1 + i).toLocaleDateString(locale, { weekday: 'long' });
    return [
        { value: 'once', label: t('assignments.when.once', 'Once') },
        { value: 'day', label: t('assignments.when.daily', 'Every day') },
        { value: 'weekdays', label: t('assignments.when.weekdays', 'Every weekday') },
        ...WEEK_DAYS.map((day, i) => ({ value: day, label: t('assignments.when.every_day_of_week', 'Every {day}', { day: weekday(i) }) })),
    ];
}

function WhenRow({ view, asksWhen, unread, onChoose }: Pick<AssignmentReviewProps, 'view' | 'asksWhen' | 'unread' | 'onChoose'>) {
    const { t, locale } = useTranslation();
    const [editing, setEditing] = useState(asksWhen);
    const selectId = useId();
    const timeId = useId();
    const payload = view.payload;
    if (!isClockPayload(payload)) return <span>{dayWords(payload, t)}</span>;
    const time = timeOf(payload);
    const choice = dayChoiceOf(payload);
    const showTime = hasTimeOfDay(payload);
    // Right away has no time of day to say.
    const saysTime = showTime && !(payload.startNow && !payload.repeatInterval && !payload.daysOfWeek?.length);
    if (!editing) {
        return (
            <span className="flex flex-wrap items-center gap-2">
                <span data-testid="assignment-review-when">{dayWords(payload, t)}{saysTime ? ` ${t('assignments.when.at', 'at {time}', { time })}` : ''}</span>
                <button type="button" className={LINK} onClick={() => setEditing(true)}>{t('assignments.review.change', 'Change')}</button>
            </span>
        );
    }
    return (
        <span className="flex flex-col gap-2">
            {asksWhen && <span className={MUTED}>{unread
                ? t('cowork_home_flow.review.unread_when', 'Bee could not read when. Choose it here.')
                : t('assignments.when.ask', 'Your description does not say when. Choose when Bee does it.')}</span>}
            <span className="flex flex-wrap items-center gap-2">
                <label htmlFor={selectId} className="sr-only">{t('assignments.when.label', 'When')}</label>
                <select id={selectId} className={`${FIELD} w-auto`} value={choice} data-testid="assignment-review-day"
                    onChange={(e) => onChoose({ schedule: schedulePartOf(withDay(payload, e.target.value as DayChoice, time)) })}>
                    {choice === '' && <option value="">{dayWords(payload, t)}</option>}
                    {dayOptions(t, locale || 'en').map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                {showTime && <>
                    <label htmlFor={timeId} className={MUTED}>{t('assignments.when.at_label', 'at')}</label>
                    <CoworkTimeField id={timeId} value={time} onChange={(next) => onChoose({ schedule: schedulePartOf(withTime(payload, next)) })} />
                </>}
                <button type="button" className={LINK} onClick={() => { onChoose({ schedule: schedulePartOf(payload) }); setEditing(false); }}>{t('assignments.review.done', 'Done')}</button>
            </span>
        </span>
    );
}

function ReadsRow({ view, catalogue }: Pick<AssignmentReviewProps, 'view' | 'catalogue'>) {
    const { t } = useTranslation();
    if (view.apps === null) return <span>{t('assignments.review.reads_chosen', 'Bee picks the apps it needs from what you connected, and shows them after the test.')}</span>;
    if (view.apps.length === 0) return <span>{t('assignments.review.reads_nothing', 'Nothing outside Bee Flow: only what you wrote here.')}</span>;
    const names = view.apps.map((id) => catalogue.find((a) => a.id === id)?.label ?? id);
    return <span data-testid="assignment-review-reads">{names.join(', ')}</span>;
}

function AddressField({ onAdd }: { onAdd: (address: string) => void }) {
    const { t } = useTranslation();
    const [value, setValue] = useState('');
    const id = useId();
    const add = () => { if (isAddress(value)) { onAdd(value.trim()); setValue(''); } };
    return (
        <span className="flex flex-wrap items-center gap-2">
            <label htmlFor={id} className="sr-only">{t('assignments.review.add_address', 'Add an e-mail address')}</label>
            <input id={id} type="email" maxLength={320} className={`${FIELD} max-w-[280px]`} value={value} placeholder={t('assignments.review.address_placeholder', 'name@example.com')}
                onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
            <Button size="sm" variant="secondary" disabled={!isAddress(value)} onClick={add}>{t('assignments.review.add', 'Add')}</Button>
        </span>
    );
}

function SendsRow({ view, steps, asksRecipient, unread, onChoose }: Pick<AssignmentReviewProps, 'view' | 'steps' | 'asksRecipient' | 'unread' | 'onChoose'>) {
    const { t } = useTranslation();
    const approvalId = useId();
    const { payload, recipients } = view;
    if (!isClockPayload(payload)) return <span>{t('assignments.review.sends_mail_draft', 'A draft reply to the sender of each e-mail. Nothing is sent without you.')}</span>;
    if (!view.deliveryRequested && !unread) return <span>{t('assignments.review.sends_nothing', 'Nothing leaves Bee Flow. You find the result in this assignment.')}</span>;
    const names = [...(recipients.me ? [t('assignments.review.you', 'You')] : []), ...recipients.others];
    return (
        <span className="flex flex-col gap-2">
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
            <AddressField onAdd={(address) => onChoose({ recipients: withRecipient(recipients, address) })} />
            {view.sendsToOthers && (steps ? (
                <span className="flex items-start gap-2">
                    <input id={approvalId} type="checkbox" className="mt-1" checked={view.showFirst} onChange={(e) => onChoose({ showFirst: e.target.checked })}
                        aria-describedby={`${approvalId}-hint`} data-testid="assignment-review-approval" />
                    <span>
                        <label htmlFor={approvalId} className="font-medium">{t('assignments.review.approval', 'Needs your approval each time')}</label>
                        <span id={`${approvalId}-hint`} className={`block ${MUTED}`}>{t('cowork_home_flow.review.approval_hint', 'Bee shows you each message before it goes to someone else, under Needs you.')}</span>
                    </span>
                </span>
            ) : <span className={MUTED}>{t('assignments.review.approval_ai', 'Without fixed steps Bee cannot ask you first: what it writes is sent as it is.')}</span>)}
        </span>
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
            ) : <p className={`${MUTED} mb-4`}>{t('assignments.review.intro', 'Check it once. You can change anything here before the test.')}</p>}
            <dl className="m-0 grid grid-cols-1 items-start gap-x-6 gap-y-1 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-y-4">
                <dt className={LABEL}><label htmlFor={nameId}>{t('assignments.review.name', 'Name')}</label></dt>
                <dd className={VALUE}><input id={nameId} type="text" maxLength={500} className={FIELD} value={view.title} onChange={(e) => onChoose({ title: e.target.value })} data-testid="assignment-review-name" /></dd>
                <dt className={LABEL}>{t('assignments.review.what', 'What Bee does')}</dt>
                <dd className={VALUE}>
                    <span className="block whitespace-pre-wrap break-words">{view.payload.prompt}</span>
                    <button type="button" className={`${LINK} mt-1`} onClick={props.onEditDescription}>{t('assignments.review.edit_description', 'Change the description')}</button>
                </dd>
                <dt className={LABEL}>{t('assignments.when.label', 'When')}</dt>
                <dd className={VALUE}><WhenRow view={view} asksWhen={props.asksWhen} unread={props.unread} onChoose={onChoose} /></dd>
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
                    : t('assignments.review.how_ai', 'Your organisation has no fixed steps, so Bee works it out each time. The test runs it once for real.')}
            </p>
        </section>
    );
}
