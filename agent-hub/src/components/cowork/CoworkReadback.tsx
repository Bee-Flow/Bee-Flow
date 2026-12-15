/**
 * The readback: what Bee understood of a sentence, before anything is made. The job, when it runs, who gets the result
 * and what it uses, each with its own small way to change it, then one button. What the sentence left open is asked in
 * its own row (when it runs), so a clear job needs no question and an unclear one no second screen. What has no row
 * (the wording itself) goes back to the box with "Change my request", or is simply told to Bee.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CalendarClock, ClipboardList, FlaskConical, Play, RotateCw, Users, type LucideIcon } from 'lucide-react';
import { useDeliveryReview } from './useDeliveryReview';
import { closesOnEscape } from './closesOnEscape';
import { MailSource, mailOutcome } from './MailSource';
import FirstRun from './FirstRun';
import { useStartGuard } from './useStartGuard';
import CoworkActivity from './CoworkActivity';
import CoworkConfirmAgent from './CoworkConfirmAgent';
import { SendsToRow, UsesRow } from './CoworkConfirmRows';
import CoworkModelPicker from './CoworkModelPicker';
import { confirmView, dayWords, hasTimeOfDay, isClockPayload, needsScheduleAnswer, scheduleInputs, startPayload, timeOf, type ConfirmChoices, type ConfirmView } from './coworkConfirmModel';
import { mailGapWords, ScheduleFields, useScheduleInput } from './CoworkScheduleQuestion';
import { ALERT, BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, LINK_BUTTON, META } from './coworkUi';
import type { CoworkDraft } from './useCoworkComposer';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import type { CoworkPayload, CoworkTriggerPayload } from '@/api/cowork.types';
import type { ModelTierMap } from '@/api/queries/modelTiers';
import { Summary } from '@/ui/Summary';

export interface CoworkReadbackProps {
    draft: CoworkDraft;
    /** What the owner typed: the apps and the addresses it names are read from it. */
    sentence: string;
    choices: ConfirmChoices;
    onChoose: (change: Partial<ConfirmChoices>) => void;
    /** The organisation has fixed steps: they are made and tested first, and nothing is sent. */
    steps: boolean;
    catalogue: ReadonlyArray<{ id: string; label: string }>;
    model: { tiers: ModelTierMap; value: string; onChange: (tier: string) => void };
    /** The sentence is being read again. */
    rereading: boolean;
    /** Why creating it was refused. */
    error: string | null;
    onStart: (payload: CoworkPayload | CoworkTriggerPayload) => void;
    /** Back to the box, with the sentence in it. */
    onReword: () => void;
}

const LABEL = 'text-[13px] leading-5 text-[var(--text-secondary)] sm:pt-1';
const VALUE = 'm-0 mb-3 min-w-0 text-[14px] leading-5 text-[var(--text-primary)] sm:mb-0 sm:pt-1';

function Row({ icon: Icon, label, children, testId }: { icon: LucideIcon; label: string; children: ReactNode; testId?: string }) {
    return <>
        <dt className={LABEL}><Icon aria-hidden="true" size={16} />{label}</dt>
        <dd className={VALUE} data-testid={testId}>{children}</dd>
    </>;
}

/** Closing the fields of a row: the link that opened them takes the focus back. */
function useFocusBack(row: 'cowork-readback-when' | 'cowork-readback-result') {
    const box = useRef<HTMLDivElement>(null);
    const [backs, setBacks] = useState(0);
    useEffect(() => { if (backs > 0) box.current?.closest('[data-testid="cowork-confirm"]')?.querySelector<HTMLElement>(`[data-testid="${row}"] button`)?.focus(); }, [backs, row]);
    return [box, () => setBacks(n => n + 1)] as const;
}

/** What it says now, with the link that opens its fields. */
function Said({ children, onChange, label, t }: { children: ReactNode; onChange?: () => void; label: string; t: TranslateFn }) {
    return <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
        {onChange && <button type="button" className="text-[13px] underline underline-offset-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]" onClick={onChange}
            aria-label={t('cowork_home_flow.readback.change_row', 'Change: {row}', { row: label })}>{t('cowork_home.confirm.change', 'Change')}</button>}
    </span>;
}

/** "Every Monday at 09:00", "Right away", "When a new e-mail arrives". */
function whenWords(payload: ConfirmView['payload'], t: TranslateFn, locale: string): string {
    const day = dayWords(payload, t, undefined, locale);
    if (!isClockPayload(payload) || !hasTimeOfDay(payload) || (payload.startNow && !payload.repeatInterval && !payload.daysOfWeek?.length)) return day;
    return `${day} ${t('cowork_home.confirm.at', 'at')} ${timeOf(payload)}`;
}

/** Who gets the result, in words. */
function resultWords({ payload, recipients, deliveryRequested }: ConfirmView, t: TranslateFn): string {
    if (!isClockPayload(payload)) return mailOutcome(payload, t);
    const names = [...(recipients.me ? [t('cowork_home_flow.readback.you', 'You')] : []), ...recipients.others];
    if (deliveryRequested && names.length) return names.join(', ');
    return t('cowork_home_flow.readback.result_here', 'You find it here, in the assignment.');
}

/** Whether someone else gets a message before its owner saw it. */
function othersWords(showFirst: boolean, t: TranslateFn): string {
    return showFirst
        ? t('cowork_home_flow.readback.show_first', 'I show you each message before it goes to someone else.')
        : t('cowork_home.confirm.show_first_off', 'Cowork still shows you each message at first. After 10 runs you let through, you can choose “Don’t ask” in the assignment.');
}

function ResultRow({ view, steps, onChoose, canAsk, t }: Pick<CoworkReadbackProps, 'steps' | 'onChoose'> & { view: ConfirmView; canAsk: boolean; t: TranslateFn }) {
    const [changing, setChanging] = useState(!!view.addressDraft);
    const [row, focusBack] = useFocusBack('cowork-readback-result');
    const label = t('cowork_home_flow.readback.result', 'Result to');
    const editable = view.deliveryRequested && isClockPayload(view.payload);
    const fields = useRef<HTMLDivElement>(null);
    useEffect(() => { if (changing) fields.current?.querySelector<HTMLElement>('input, button')?.focus(); }, [changing]);
    const done = () => { setChanging(false); focusBack(); };
    const close = () => { onChoose({ addressDraft: '' }); done(); };
    return <Row icon={Users} label={label} testId="cowork-readback-result"><div ref={row}>
        {changing ? <div ref={fields} onKeyDownCapture={closesOnEscape(close)}>
            <SendsToRow view={view} onChoose={onChoose} t={t} steps={steps} />
            <button type="button" className={LINK_BUTTON} disabled={!!view.addressDraft?.trim()} onClick={done}>{t('assignments.review.done', 'Done')}</button>
        </div>
            : <Said label={label} t={t} onChange={editable ? () => setChanging(true) : undefined}>{resultWords(view, t)}</Said>}
        {!changing && canAsk && view.sendsToOthers && <span className={`block ${META}`}>{othersWords(view.showFirst, t)}</span>}
    </div></Row>;
}

/** Why the button waits, in the words of the row that is still open. */
function openWords(gap: ReturnType<typeof useScheduleInput>['gap'], t: TranslateFn): string | null {
    switch (gap) {
        case 'moment': return t('cowork_home_flow.when.moment', 'Choose when I do this.');
        case 'how_often': return t('cowork_home_flow.when.how_often', 'Choose how often I do this.');
        case 'day': return t('cowork_home_flow.when.day', 'Choose the day.');
        case 'date': return t('cowork_home_flow.when.date', 'Choose the date.');
        case 'time': return t('cowork_home_flow.when.time', 'Choose the time.');
        default: return null;
    }
}

/** The When row: its words, or its fields while it is open or being changed. */
function useWhen({ draft, choices }: Pick<CoworkReadbackProps, 'draft' | 'choices'>, view: ConfirmView) {
    const [changing, setChanging] = useState(false);
    const clock = isClockPayload(view.payload) ? view.payload : null;
    const asked = !choices.schedule && needsScheduleAnswer(draft);
    const open = !!clock && (asked || changing);
    return { clock, asked, open, setChanging };
}

type When = ReturnType<typeof useWhen>;

/** The fields of the When row. Opened by its Change link, the focus goes into them. */
function WhenFields({ draft, when, input, onKeep, t }: { draft: CoworkDraft; when: When; input: ReturnType<typeof useScheduleInput>; onKeep: () => void; t: TranslateFn }) {
    const box = useRef<HTMLDivElement>(null);
    const change = !when.asked;
    useEffect(() => { if (change) box.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], select, input')?.focus(); }, [change]);
    const known = change ? {} : scheduleInputs(draft);
    const gapWords = draft.spec?.mailStartGap;
    return <div ref={box} className="grid justify-items-start gap-2" onKeyDownCapture={change ? closesOnEscape(onKeep) : undefined}>
        {when.asked && gapWords && <p className={`m-0 ${META}`} role="note" data-testid="cowork-mail-gap">{mailGapWords(gapWords, t)}</p>}
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2 text-[13px]"><ScheduleFields input={input} {...known} /></div>
        {change && <button type="button" className={LINK_BUTTON} onClick={onKeep}>{t('cowork_home_flow.readback.keep', 'Keep it as it was')}</button>}
    </div>;
}

/** What pressing the button does, so nobody has to guess. */
function nextWords(steps: boolean, mail: boolean, t: TranslateFn): string {
    if (mail && !steps) return t('cowork_guide.mail_live', 'Once you turn this on, a new message can start the agent without a test.');
    return steps
        ? t('cowork_home_flow.readback.next_steps', 'I make the steps and test them once, in about 1 to 2 minutes. Nothing is sent or changed, and it runs only after you approve it.')
        : t('cowork_guide.live', 'There is no test run. Once you start the assignment, Bee can make changes and send messages.');
}

function StartRow({ fixed, mail, immediate, busy, error, waits, start, onReword, t }: {
    fixed: boolean; mail: boolean; immediate: boolean; busy: boolean; error: string | null; waits: string | null; start: (() => void) | null; onReword: () => void; t: TranslateFn;
}) {
    const hint = useId();
    const label = fixed ? t('cowork_home.confirm.set_up', 'Set up and test')
        : immediate ? t('cowork_guide.run_now', 'Run now') : t('assignments.turn_on', 'Turn on');
    const Icon = error ? RotateCw : fixed ? FlaskConical : Play;
    return <div className="cowork-readback-start">
        {error && <p role="alert" className={ALERT}>{error}</p>}
        <p id={hint} className={`m-0 max-w-[34rem] text-pretty ${META}`}>{waits ?? nextWords(fixed, mail, t)}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
            <button type="button" className={BUTTON_PRIMARY} disabled={busy || !start} aria-describedby={hint} onClick={() => start?.()} data-testid="cowork-readback-start">
                <Icon size={16} aria-hidden="true" />{error ? t('cowork_task.retry', 'Try again') : label}
            </button>
            <button type="button" className={BUTTON_SECONDARY} onClick={onReword}>{t('cowork_home_flow.readback.reword', 'Change my request')}</button>
        </div>
    </div>;
}

/** The parts that rarely need a change, folded away: the agent, the apps and the model. */
function Options({ draft, view, choices, steps, catalogue, model, onChoose, t }: Pick<CoworkReadbackProps, 'draft' | 'choices' | 'steps' | 'catalogue' | 'model' | 'onChoose'> & { view: ConfirmView; t: TranslateFn }) {
    return <div className="mt-3 grid gap-2">
        <CoworkConfirmAgent view={view} spec={draft.spec} chosen={choices.agentId} steps={steps} onChoose={onChoose} t={t} />
        <details data-testid="cowork-confirm-options">
            <Summary className="text-[13px] text-[var(--text-secondary)]">{t('cowork_home.confirm.apps_and_model', 'Apps and model')}</Summary>
            <div className="mt-2 grid gap-3">
                <UsesRow view={view} onChoose={onChoose} t={t} catalogue={catalogue} />
                <CoworkModelPicker tiers={model.tiers} value={model.value} onChange={model.onChange} t={t} />
            </div>
        </details>
    </div>;
}

/** A start on a new e-mail has no moment to choose; its fields are never shown. */
const NO_CLOCK: CoworkPayload = { title: '', prompt: '', nextRunAt: '1970-01-01T00:00:00.000Z', repeatInterval: null, modelTier: 'auto', timezone: 'UTC' };

function ReviewedTime({ warning, schedule }: { warning: string | null; schedule: Parameters<typeof FirstRun>[0]['schedule'] }) {
    return warning ? <p role="alert" className={ALERT}>{warning}</p> : <FirstRun schedule={schedule} />;
}

function ReadbackCard({ view, when, onKeep, ...props }: CoworkReadbackProps & { view: ConfirmView; when: When; onKeep: () => void }) {
    const { draft, sentence, choices, onChoose, steps, catalogue, rereading, error, onStart, onReword } = props;
    const { t, locale } = useTranslation();
    const input = useScheduleInput({ payload: when.clock ?? NO_CLOCK, ...scheduleInputs(draft), change: !when.asked });
    // A task on a new mail without an agent runs as its fixed steps, made and tested like a clock task.
    const fixed = steps && (isClockPayload(view.payload) || !view.payload.agentId);
    const schedule = when.open ? input.answer() : null;
    const reviewedTime = when.open ? schedule : when.clock;
    const guard = useStartGuard(reviewedTime);
    const delivery = useDeliveryReview(view, fixed, schedule);
    const start = () => {
        const answer = when.open ? input.answer() : null;
        if ((when.open && !answer) || !guard.check()) return;
        const change: Partial<ConfirmChoices> = answer ? { schedule: answer } : {};
        if (answer) { onChoose(change); when.setChanging(false); }
        onStart(startPayload(confirmView(draft, { ...choices, ...change, showFirst: delivery.reviewed.showFirst }, sentence, catalogue), fixed));
    };
    const whenLabel = t('cowork_home.confirm.when', 'When');
    return <div className={`${CARD} cowork-readback mx-auto w-full text-left`} data-tour="cowork-options">
        <dl>
            <Row icon={ClipboardList} label={t('cowork_home_flow.readback.job', 'What I do')} testId="cowork-readback-job">
                <strong className="block font-semibold break-words">{view.title}</strong>
                {view.payload.prompt !== view.title && <span className="block max-h-40 overflow-auto whitespace-pre-wrap break-words">{view.payload.prompt}</span>}
            </Row>
            <Row icon={CalendarClock} label={whenLabel} testId="cowork-readback-when">
                {when.open ? <WhenFields draft={draft} when={when} input={input} onKeep={onKeep} t={t} />
                    : <Said label={whenLabel} t={t} onChange={when.clock ? () => when.setChanging(true) : undefined}>{whenWords(view.payload, t, locale)}</Said>}
                <MailSource view={view} onChoose={onChoose} />
                <ReviewedTime warning={guard.warning} schedule={reviewedTime} />
            </Row>
            <ResultRow view={view} steps={fixed} canAsk={delivery.canAsk} onChoose={onChoose} t={t} />
        </dl>
        <Options {...props} view={view} t={t} />
        <div className="mt-3 empty:hidden">{delivery.confirmation}</div>
        <StartRow fixed={fixed} mail={!when.clock} immediate={!!reviewedTime?.startNow} busy={rereading || delivery.blocked} error={error} waits={when.open ? openWords(input.gap, t) : null} onReword={onReword} t={t}
            start={guard.warning || (when.open && !schedule) ? null : start} />
    </div>;
}

export default function CoworkReadback(props: CoworkReadbackProps) {
    const { draft, sentence, choices, catalogue, rereading } = props;
    const { t } = useTranslation();
    const view = confirmView(draft, choices, sentence, catalogue);
    const when = useWhen(props, view);
    const [card, focusBack] = useFocusBack('cowork-readback-when');
    return <CoworkActivity message={t('cowork_home_flow.readback.heading', 'This is what I understood. Is it right?')} work={{ action: 'ask' }} tone="rest" testId="cowork-confirm">
        {/* Opened and closed, the When row starts again from what the assignment says then. */}
        <div ref={card}><ReadbackCard key={JSON.stringify([when.open, draft.spec, draft.payload])} {...props} view={view} when={when} onKeep={() => { when.setChanging(false); focusBack(); }} /></div>
        <p className={`m-0 text-center ${META}`}>{rereading
            ? t('cowork_home.confirm.rereading', 'Reading your sentence again…')
            : t('cowork_home_flow.readback.or_tell', 'Or tell me below what should be different.')}</p>
    </CoworkActivity>;
}
