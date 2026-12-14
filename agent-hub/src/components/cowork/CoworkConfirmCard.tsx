/** The orb asks for missing details. The editable task review belongs to Advanced. */
import { useId, useState } from 'react';
import { useReadableTables } from '@/api/coworkStart';
import { MailSource, mailOutcome } from './MailSource';
import { SendsToRow, UsesRow } from './CoworkConfirmRows';
import { ENTER } from './coworkMotion';
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, FIELD, FIELD_WIDE, LINK_INLINE, META } from './coworkUi';
import {
    canTestDraft, dayChoiceOf, WEEK_DAYS, confirmView, dayWords, hasTimeOfDay, isAddress, isClockPayload, scheduleInputs, missingDestination, needsScheduleAnswer, schedulePartOf, startPayload, timeOf, withDay, withTime,
    type ConfirmChoices, type ConfirmView, type DayChoice,
} from './coworkConfirmModel';
import CoworkActivity from './CoworkActivity';
import CoworkBriefQuestion from './CoworkBriefQuestion';
import CoworkConfirmAgent from './CoworkConfirmAgent';
import CoworkModelPicker from './CoworkModelPicker';
import CoworkScheduleQuestion from './CoworkScheduleQuestion';
import CoworkTimeField from './CoworkTimeField';
import { useStartGuard } from './useStartGuard';
import { repeatLabel } from './coworkSchedule';
import useCoworkApps from './useCoworkApps';
import type { CoworkDraft, UseCoworkComposerReturn } from './useCoworkComposer';
import { useCanReviewMessages, useDeliveryReview } from './useDeliveryReview';
import { useMayHaveSteps } from './useMayHaveSteps';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import type { CoworkPayload, CoworkTriggerPayload } from '@/api/cowork.types';
import type { ModelTierMap } from '@/api/queries/modelTiers';
import { Summary } from '@/ui/Summary';

/** The weekday's own name, in the reader's language: Monday … Sunday (noon of a week that starts on a Monday). */
const weekdayName = (i: number, locale: string): string => new Date(2024, 0, 8 + i, 12).toLocaleDateString(locale, { weekday: 'long' });

/** The day to choose. `current`: what the card understood, kept selected while the owner changes it; '' when the sentence said no day. */
function DayPicker({ current, onPick, onLeave, t, locale }: { current: DayChoice | ''; onPick: (choice: DayChoice) => void; onLeave: () => void; t: TranslateFn; locale: string }) {
    return (
        <>
            <label htmlFor="cowork-confirm-day" className="sr-only">{t('cowork_home.confirm.which_day', 'Which day?')}</label>
            <select id="cowork-confirm-day" className={FIELD} value={current} onChange={(e) => { if (e.target.value) onPick(e.target.value as DayChoice); }} onBlur={onLeave}>
                {current === '' && <option value="">{t('cowork_home.confirm.which_day', 'Which day?')}</option>}
                <option value="once">{t('cowork_home.confirm.once', 'Just once, today')}</option>
                <option value="day">{repeatLabel('daily', t)}</option>
                <option value="weekdays">{repeatLabel('weekdays', t)}</option>
                {WEEK_DAYS.map((d, i) => <option key={d} value={d}>{t('cowork_home.confirm.every_day', 'Every {day}', { day: weekdayName(i, locale) })}</option>)}
            </select>
        </>
    );
}

interface WhenFieldProps {
    setTimeInvalid: (invalid: boolean) => void;
    payload: CoworkPayload | CoworkTriggerPayload;
    asking: boolean;
    setChanging: (changing: boolean) => void;
    onChoose: (change: Partial<ConfirmChoices>) => void;
}

/** When: the day (or "Which day?"), the time, and Change. */
function WhenField({ payload, asking, setChanging, setTimeInvalid, onChoose }: WhenFieldProps) {
    const { t, locale } = useTranslation();
    const clock = isClockPayload(payload) ? payload : null;
    const showTime = hasTimeOfDay(payload);
    const pick = (choice: DayChoice) => {
        if (!clock) return;
        onChoose({ schedule: schedulePartOf(withDay(clock, choice, timeOf(clock))) });
        setChanging(false);
    };
    return (
        <div className="min-w-0 flex flex-wrap items-center gap-2" data-testid="cowork-confirm-when">
            {asking ? <DayPicker current={clock ? dayChoiceOf(clock) : ''} onPick={pick} onLeave={() => setChanging(false)} t={t} locale={locale || 'en'} /> : <span>{dayWords(payload, t, undefined, locale)}{showTime ? ` ${t('cowork_home.confirm.at', 'at')}` : ''}</span>}
            {clock && showTime && (
                <>
                    <label htmlFor="cowork-confirm-time" className="sr-only">{t('cowork_home.confirm.what_time', 'At what time?')}</label>
                    <CoworkTimeField id="cowork-confirm-time" value={timeOf(clock)} onInvalidTime={() => setTimeInvalid(true)} onChange={(time) => {
                        setTimeInvalid(false);
                        onChoose({ schedule: schedulePartOf(withTime(clock, time)) });
                    }} />
                </>
            )}
            {clock && !asking && <button type="button" className={LINK_INLINE} onClick={() => setChanging(true)}>{t('cowork_home.confirm.change', 'Change')}</button>}
        </div>
    );
}

const ROW_LABEL = 'text-[13px] leading-5 text-[var(--text-secondary)] sm:pt-2';
const ROW_VALUE = 'm-0 mb-3 sm:mb-0 min-w-0 text-[14px] font-medium text-[var(--text-primary)]';

/** What the card says under its rows: what is still asked, or what "Set up and test" does. */
function hintOf(steps: boolean, t: TranslateFn): string {
    return steps
        ? t('cowork_home.confirm.after_set_up', 'Cowork sets up the steps and tests them once. Nothing is sent during the test, and it runs for real only after you approve the steps.')
        : t('cowork_home.confirm.after_start_ai', 'Your organisation has no fixed steps, so Bee works this assignment out on every run.');
}

export interface CoworkConfirmCardProps {
    guided?: boolean;
    advanced: boolean;
    onAdvanced: () => void;
    cowork: UseCoworkComposerReturn;
    /** What the owner typed: the apps and the addresses it names are read from it. */
    sentence: string;
    /** What the owner changed by hand, and how they change more. */
    choices: ConfirmChoices;
    onChoose: (change: Partial<ConfirmChoices>) => void;
    /** The sentence was edited and is being read again. */
    rereading?: boolean;
    onStart: (payload: CoworkPayload | CoworkTriggerPayload) => void;
    onClarify: (detail: string) => void;
    onCancel: () => void;
    /** The AI model of the assignment to be, chosen before it exists. Without it the card offers no model. */
    model?: { tiers: ModelTierMap; value: string; onChange: (tier: string) => void };
}

interface RowsProps { setTimeInvalid: WhenFieldProps['setTimeInvalid']; view: ConfirmView; steps: boolean; asking: boolean; setChanging: (changing: boolean) => void; onChoose: (change: Partial<ConfirmChoices>) => void; catalogue: ReadonlyArray<{ id: string; label: string }>; t: TranslateFn }

function ConfirmRows({ view, steps, asking, setChanging, setTimeInvalid, onChoose, catalogue, t }: RowsProps) {
    const clock = isClockPayload(view.payload);
    return (
        <dl className="grid grid-cols-1 sm:grid-cols-[88px_minmax(0,1fr)] gap-x-4 gap-y-1 sm:gap-y-3 items-start m-0">
            <dt className={ROW_LABEL}><label htmlFor="cowork-confirm-name">{t('cowork_home.confirm.what', 'Assignment name')}</label></dt>
            <dd className={ROW_VALUE}>
                <input id="cowork-confirm-name" type="text" maxLength={500} className={FIELD_WIDE} value={view.title} onChange={(e) => onChoose({ title: e.target.value })} data-testid="cowork-confirm-name" />
            </dd>
            <dt className={ROW_LABEL}>{t('cowork_home.confirm.when', 'When')}</dt>
            <dd className={ROW_VALUE}><WhenField setTimeInvalid={setTimeInvalid} payload={view.payload} asking={asking} setChanging={setChanging} onChoose={onChoose} /><MailSource view={view} onChoose={onChoose} /></dd>
            <dt className={ROW_LABEL}>{t('cowork_home.confirm.uses', 'Uses')}</dt>
            <dd className={ROW_VALUE}><UsesRow view={view} onChoose={onChoose} t={t} catalogue={catalogue} /></dd>
            {view.deliveryRequested && clock ? <>
            <dt className={ROW_LABEL}>{t('cowork_home.confirm.sends_to', 'Sends to')}</dt>
            <dd className={`${ROW_VALUE} mb-0`}>
                <SendsToRow view={view} onChoose={onChoose} t={t} steps={steps} />
            </dd>
            </> : <>
                <dt className={ROW_LABEL}>{t('cowork_home.confirm.result', 'Result')}</dt>
                <dd className={ROW_VALUE}>{isClockPayload(view.payload) ? t('cowork_home.confirm.in_task', 'Available in this Cowork assignment') : mailOutcome(view.payload, t)}</dd>
            </>}
        </dl>
    );
}

function ReviewSummary({ view, steps, t }: Pick<RowsProps, 'view' | 'steps' | 't'>) {
    const { payload, recipients } = view;
    const names = [...(recipients.me ? [t('cowork_home.confirm.me', 'Me')] : []), ...recipients.others];
    const delivery = !isClockPayload(payload) ? mailOutcome(payload, t)
        : names.length ? [t('cowork_home.confirm.sends_to', 'Sends to'), names.join(', ')].join(' · ')
            : t('cowork_home.confirm.in_task', 'Available in this Cowork assignment');
    return <div className="grid gap-1">

        <p className={META}>{dayWords(payload, t)} {isClockPayload(payload) && hasTimeOfDay(payload) && timeOf(payload)}</p>
        <p className={META}>{delivery}</p>
        {view.sendsToOthers && steps && <p className={META}>{view.showFirst
            ? t('cowork_home.confirm.show_first_on', 'Nothing goes to someone else before you have seen it, under Needs you.')
            : t('cowork_home.confirm.show_first_off', 'Cowork still shows you each message at first. After 10 runs you let through, you can choose “Don’t ask” in the assignment.')}</p>}
    </div>;
}

function ReviewFields(props: RowsProps) {
    return <>
        <details className="rounded-lg bg-[var(--bg-secondary)] px-3 py-2 text-[13px]">
            <Summary className="font-medium">{props.t('cowork_home.confirm.instructions', 'View assignment instructions')}</Summary>
            <p className="mt-2 whitespace-pre-wrap break-words text-[var(--text-secondary)]">{props.view.payload.prompt}</p>
        </details>
        <ConfirmRows {...props} />
    </>;
}

function targetQuestion(target: 'folder' | 'table' | 'recipient', t: TranslateFn) {
    return {
        folder: t('cowork_home.confirm.target_folder', 'Which folder should receive the files?'),
        table: t('cowork_home.confirm.target_table', 'Which table should receive the rows?'),
        recipient: t('cowork_home.confirm.target_recipient', 'Who should receive the result?'),
    }[target];
}

function AskDestination({ target, onAnswer, onCancel, submitLabel, t }: {
    target: 'folder' | 'table' | 'recipient'; onAnswer: (answer: string) => void; onCancel: () => void; submitLabel: string; t: TranslateFn;
}) {
    const [answer, setAnswer] = useState('');
    const tables = useReadableTables(target === 'table');
    const list = useId();
    const question = targetQuestion(target, t);
    const me = t('cowork_home.confirm.me', 'Me');
    const valid = target === 'recipient' ? answer === me || isAddress(answer) : !!answer.trim();
    return <CoworkActivity message={question} work={{ action: 'ask' }} tone="rest" testId="cowork-confirm">
        <form className="flex flex-wrap justify-center items-center gap-2" onSubmit={event => {
            event.preventDefault();
            if (valid) onAnswer(answer.trim());
        }}>
            <label><span className="sr-only">{question}</span>
                <input className={FIELD_WIDE} list={list} value={answer} maxLength={300} onChange={event => setAnswer(event.target.value)}
                    placeholder={target === 'recipient' ? t('cowork_home.confirm.address_placeholder', 'name@example.com') : undefined} />
            </label>
            <datalist id={list}>
                {target === 'table' && tables.data?.map(table => <option key={table.id} value={table.name || table.id} />)}
                {target === 'recipient' && <option value={me} />}
            </datalist>
            <button type="button" className={LINK_INLINE} onClick={onCancel}>{t('cowork_home.confirm.cancel', 'Cancel')}</button>
            <button className={BUTTON_PRIMARY} disabled={!valid}>{submitLabel}</button>
        </form>
    </CoworkActivity>;
}

function scheduleToAsk(draft: CoworkDraft, choices: ConfirmChoices) {
    if (choices.schedule || !isClockPayload(draft.payload)) return null;
    return needsScheduleAnswer(draft) ? draft.payload : null;
}

type DraftProps = CoworkConfirmCardProps & {
    draft: CoworkDraft; view: ConfirmView; steps: boolean; catalogue: RowsProps['catalogue']; t: TranslateFn;
};

/** The apps and the model of the assignment to be, folded away on the short card. */
function CardOptions({ view, catalogue, onChoose, model, t }: Pick<DraftProps, 'view' | 'catalogue' | 'onChoose' | 'model' | 't'>) {
    return <details className="text-left" data-testid="cowork-confirm-options">
        <Summary className="text-[13px] text-[var(--text-secondary)]">{t('cowork_home.confirm.apps_and_model', 'Apps and model')}</Summary>
        <div className="mt-2 grid gap-3">
            <UsesRow view={view} onChoose={onChoose} t={t} catalogue={catalogue} />
            {model && <CoworkModelPicker tiers={model.tiers} value={model.value} onChange={model.onChange} t={t} />}
        </div>
    </details>;
}

function DraftReview({ advanced, onAdvanced, cowork, draft, choices, view, steps, catalogue, onChoose, rereading, onStart, onCancel, model, t }: DraftProps) {
    const [changing, setChanging] = useState(false);

    // A task on a new mail without an agent runs as its fixed steps, set up and tested like a clock task.
    const fixed = steps && (isClockPayload(view.payload) || !view.payload.agentId);
    const delivery = useDeliveryReview(view, fixed);
    const [timeInvalid, setTimeInvalid] = useState(false);
    const guard = useStartGuard(view.payload);
    const warning = guard.warning && <p role="alert" className={META}>{guard.warning}</p>;
    const busy = cowork.submitting || rereading || delivery.blocked || !!guard.warning || (advanced && hasTimeOfDay(view.payload) && timeInvalid);
    const start = () => { if (guard.check()) onStart(startPayload(delivery.reviewed, fixed)); };
    if (!advanced) return <CoworkActivity message={fixed ? view.title : t('cowork_home.confirm.start_question', 'Start “{title}” on this schedule?', { title: view.title })} work={{ action: 'ask' }} tone="rest" testId="cowork-confirm">
        <div className="grid gap-3 text-center">
            <ReviewSummary view={view} steps={delivery.canAsk} t={t} />
            {warning}
            <MailSource view={view} onChoose={onChoose} />
            <CoworkConfirmAgent view={view} spec={draft.spec} chosen={choices.agentId} steps={steps} onChoose={onChoose} t={t} />
            <CardOptions view={view} catalogue={catalogue} onChoose={onChoose} model={model} t={t} />
            {delivery.confirmation}
            <div className="flex justify-center gap-2">
                <button className={LINK_INLINE} onClick={onCancel}>{t('cowork_home.confirm.cancel', 'Cancel')}</button>
                <button className={BUTTON_PRIMARY} disabled={busy} onClick={start}>{startLabel(false, fixed, t)}</button>
            </div>
        </div>
    </CoworkActivity>;
    return (
        <section className={`${CARD} ${ENTER} p-4 flex flex-col gap-4`} aria-labelledby="cowork-confirm-heading" data-testid="cowork-confirm" data-tour="cowork-options">
            <h2 id="cowork-confirm-heading" className="m-0 text-[16px] leading-6 font-semibold text-[var(--text-primary)]">{t('cowork_home.confirm.heading', 'Review your assignment')}</h2>
            <ReviewFields setTimeInvalid={setTimeInvalid} view={view} steps={fixed} asking={changing} setChanging={setChanging} onChoose={onChoose} catalogue={catalogue} t={t} />
            <CoworkConfirmAgent view={view} spec={draft.spec} chosen={choices.agentId} steps={steps} onChoose={onChoose} t={t} />
            <button type="button" aria-expanded={advanced} className={LINK_INLINE + ' self-start'} onClick={onAdvanced}>{t('cowork_overview.advanced', 'Advanced')}</button>
            {delivery.confirmation}
            <p className={META}>{hintOf(fixed, t)}</p>
            {warning}
            {rereading && <p role="status" className={META}>{t('cowork_home.confirm.rereading', 'Reading your sentence again…')}</p>}
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={BUTTON_PRIMARY} data-testid="cowork-confirm-start" disabled={busy} onClick={start}>
                    {startLabel(cowork.submitting && !rereading, fixed, t)}
                </button>
                <button type="button" className={BUTTON_SECONDARY} disabled={cowork.submitting && !rereading} onClick={onCancel}>{t('cowork_home.confirm.cancel', 'Cancel')}</button>
            </div>
        </section>
    );
}

/** Apply the last answer directly to the held test. Live tasks still need an explicit Start. */
function DraftQuestions(props: DraftProps) {
    const { draft, view, choices, onChoose, onStart, onCancel, sentence, catalogue, t } = props;
    const schedule = scheduleToAsk(draft, choices);
    const target = missingDestination(draft, view, choices);
    const canAsk = useCanReviewMessages(props.steps);
    const quick = !props.advanced && props.steps && canTestDraft(view.payload) && (!view.deliveryRequested || canAsk);
    const nextLabel = t('cowork_home.examples.next', 'Continue');
    const apply = (change: Partial<ConfirmChoices>, complete: boolean) => {
        onChoose(change);
        if (quick && complete) {
            const answered = confirmView(draft, { ...choices, ...change }, sentence, catalogue);
            onStart(startPayload(answered, true));
        }
    };
    if (props.rereading && (target || schedule)) return <CoworkActivity message={t('cowork_home.activity.thinking', 'I’m working out what your assignment needs.')} testId="cowork-confirm" />;
    if (target) return <AskDestination key={target} target={target} t={t} onCancel={onCancel}
        submitLabel={quick && !schedule ? startLabel(false, true, t) : nextLabel} onAnswer={answer => {
            if (target !== 'recipient') { props.onClarify(targetQuestion(target, t) + ' ' + answer); return; }
            const me = answer === t('cowork_home.confirm.me', 'Me');
            apply({ recipients: { me, others: me ? [] : [answer] } }, !schedule);
        }} />;
    if (schedule) return <CoworkScheduleQuestion payload={schedule} {...scheduleInputs(draft)} mailGap={draft.spec?.mailStartGap} sentence={sentence}
        submitLabel={quick ? startLabel(false, true, t) : nextLabel} onCancel={onCancel} onAnswer={schedule => apply({ schedule }, true)} />;
    return <DraftReview {...props} />;
}

export default function CoworkConfirmCard(props: CoworkConfirmCardProps) {
    const { t } = useTranslation();
    const steps = useMayHaveSteps();
    const { availableApps } = useCoworkApps();
    const draft = props.cowork.draft;
    if (!draft) return null;
    const clarification = draft.spec?.clarification;
    if (clarification && !props.advanced) {
        if (props.rereading) return <CoworkActivity message={t('cowork_home.activity.thinking', 'I’m working out what your assignment needs.')} testId="cowork-confirm" />;
        return <CoworkBriefQuestion useConversation={props.guided} key={clarification.question} clarification={clarification} onAnswer={props.onClarify} onCancel={props.onCancel} />;
    }
    const catalogue = availableApps.filter(app => !app.isStep);
    const view = confirmView(draft, props.choices, props.sentence, catalogue);
    return <DraftQuestions {...props} draft={draft} view={view} steps={steps} catalogue={catalogue} t={t} />;
}

function startLabel(starting: boolean, steps: boolean, t: TranslateFn): string {
    if (starting) return t('cowork_home.confirm.starting', 'Starting…');
    return steps ? t('cowork_home.confirm.set_up', 'Set up and test') : t('cowork_home.confirm.start_ai', 'Start');
}
