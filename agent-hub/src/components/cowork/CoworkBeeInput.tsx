/**
 * Bee's input on the Cowork home: the orb, what Bee shows and says above the box, and the box itself. What a sentence
 * leads to is ./useBeeHome.ts; what is typed or open is kept for this tab (./coworkHomeDraft.ts).
 */
import { useContext, useEffect, useEffectEvent, useRef, type ReactNode } from 'react';
import { useStartExamples } from './assignments/ExampleChips';
import { FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { ActivitySlot } from './assignments/HomeActivity';
import { TaskMessageInput } from './task/TaskMessageInput';
import { useTranslation } from '@/hooks/useTranslation';
import { keepSentence } from './coworkHomeDraft';
import CoworkOrb, { HasTaskOrb } from './CoworkOrb';
import type { HomeTransfer } from './coworkSheetPanels';
import { whenLine } from './coworkOverviewModel';
import { ALERT, BUTTON_SECONDARY, LINK_INLINE, META } from './coworkUi';
import { choiceDetail } from './CoworkExistingTasks';
import { useBeeHome, type BeeInputProps, type Candidate, type Choices } from './useBeeHome';

export type { HomeDestinations } from './useBeeHome';

function TaskChoices({choices, pick, empty}: {choices: Choices; pick: (task: Candidate) => void; empty?: ReactNode}) {
    const {t, locale} = useTranslation();
    if (!choices.tasks.length) return empty ?? <p role="status">{t('cowork_home.dialog.no_tasks', 'You have no assignments yet. What would you like me to do?')}</p>;
    return <div className="cowork-bee-options">
        {choices.tasks.map(task => <button type="button" key={task.id} className={LINK_INLINE} onClick={() => pick(task)}>
            {task.title}<small>{task.sharedBy ? t('cowork_home.shared.sees', 'From {owner} · you can see it', {owner: task.sharedBy}) : choiceDetail(task, choices.tasks, t) || whenLine(task, t, false, locale)}</small>
        </button>)}
    </div>;
}

/** A request another page passed along (./CoworkPage.tsx) is taken once, when the home is on screen. */
function useHomeTransfer({seed, destinations, inputRef}: BeeInputProps, receive: (action: HomeTransfer, text: string) => void) {
    const routeIncoming = useEffectEvent(receive);
    useEffect(() => {
        if (inputRef.current?.closest('[hidden]')) return;
        const action = seed?.takeAction?.();
        if (seed && action) routeIncoming(action, seed.text);
    }, [seed, destinations?.context, inputRef]);
}

/** The sentence being read, with how long that takes and a way to stop it; or the one that failed. */
function YouAsked({ asked, failed, busy, stop }: { asked: string; failed: string; busy: boolean; stop: () => void }) {
    const { t } = useTranslation();
    const shown = asked || failed;
    if (!shown) return null;
    return <>
        <p className={META} data-testid="cowork-you-asked">{t('cowork_clarity.you_asked', 'You asked: {sentence}', { sentence: shown })}</p>
        {busy && asked && <div className="flex flex-wrap items-center justify-center gap-2">
            <p role="status" className="m-0">{t('cowork_home_flow.reading', 'Bee is reading your request. This takes a few seconds…')}</p>
            <button type="button" className={BUTTON_SECONDARY} onClick={stop}>{t('cowork_home_flow.stop', 'Stop')}</button>
        </div>}
    </>;
}

/** After a failure: the sentence again, or back in the box to change it. */
function AfterFailure({ failed, retry, edit, yourself }: { failed: string; retry: () => void; edit: () => void; yourself?: () => void }) {
    const { t } = useTranslation();
    if (!failed) return null;
    return <div className="flex justify-center gap-3">
        <button type="button" className={BUTTON_SECONDARY} onClick={retry}>{t('cowork_task.retry', 'Try again')}</button>
        <button type="button" className={LINK_INLINE} onClick={edit}>{t('cowork_clarity.edit', 'Edit')}</button>
        {yourself && <button type="button" className={LINK_INLINE} onClick={yourself}>{t('assignments.new.yourself', 'Set it up yourself')}</button>}
    </div>;
}

/** An answer that came while another page was open: said, and gone on with only when asked. */
function HeldAnswer({ sentence, goOn }: { sentence: string | undefined; goOn: () => void }) {
    const { t } = useTranslation();
    if (!sentence) return null;
    return <div className="flex flex-col items-center gap-2 text-center" data-testid="cowork-held-answer">
        <p className={`m-0 ${META}`}>{t('cowork_clarity.you_asked', 'You asked: {sentence}', { sentence })}</p>
        <p role="status" className="m-0">{t('cowork_home_flow.held', 'I know where this belongs. You were on another page, so I waited.')}</p>
        <button type="button" className={BUTTON_SECONDARY} onClick={goOn}>{t('cowork_home_flow.held_go', 'Take me there')}</button>
    </div>;
}

/** What Bee says beside the input: an error, a notice, or that the message waits for the running one. */
function BeeNotes({ error, notice, queued }: { error?: string | null; notice?: string | null; queued: boolean }) {
    const { t } = useTranslation();
    return <>
        {error && <p role="alert" className={ALERT}>{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {queued && <p role="status">{t('cowork_home.dialog.queued', 'I’ll take this up with your assignment in a moment.')}</p>}
    </>;
}

/** The short answers Bee offers as buttons. */
function AnswerOptions({ responses, busy, submit }: { responses: readonly string[]; busy: boolean; submit: (value: string) => void }) {
    if (responses.length === 0) return null;
    return <div className="cowork-answer-options">{responses.map(value =>
        <button type="button" key={value} disabled={busy} onClick={() => submit(value)}>{value}</button>)}</div>;
}

/** Said before typing at the assignment limit. */
function AtLimitLine({ count }: { count: number }) {
    const { t } = useTranslation();
    return <p className={META} data-testid="cowork-at-limit">
        {t('cowork_home.at_limit', 'You have {count} assignments, the most you can have. Delete one to add another.', { count })}
    </p>;
}

const START_BUTTON = `inline-flex min-h-9 items-center justify-center gap-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-3 py-1 font-medium text-[var(--ui-text)] hover:border-[var(--ui-border-strong)] hover:bg-[var(--ui-bg-subtle)] pointer-coarse:min-h-11 ${TEXT_SM} ${FOCUS_RING}`;

/** Everyday examples only fill the input. The person can change the request before Bee even reads it. */
function StartLine({ fill }: { fill: (example: string) => void }) {
    const { t } = useTranslation();
    const examples = useStartExamples();
    return <div className="flex w-full max-w-[42rem] flex-col items-center gap-3 text-center" data-testid="cowork-start-line">
        <p className={`m-0 text-[var(--ui-text-muted)] ${TEXT_SM}`}>{t('cowork_guide.start', 'Once or on a schedule. You’ll see the details before you start.')}</p>
        <div className="cowork-start-options flex max-w-full flex-wrap justify-center gap-2">
            {examples.map(({ icon: Icon, label, example }, index) =>
                <button key={label} type="button" className={START_BUTTON} onClick={() => fill(example)} data-testid={index === 0 ? 'cowork-start-example' : undefined}>
                    <Icon aria-hidden className="size-4 shrink-0 text-[var(--ui-text-muted)]" />{label}
                </button>)}
        </div>
    </div>;
}

/** The start line shows on the home's own empty box, while Bee says and asks nothing. */
function showsStart(props: BeeInputProps, bee: Pick<ReturnType<typeof useBeeHome>, 'busy' | 'queued' | 'responses' | 'choices' | 'surface' | 'failed' | 'held' | 'notice'>): boolean {
    const quiet = ![bee.busy, bee.queued, bee.responses.length, bee.choices, bee.surface, bee.failed, bee.held, bee.notice, props.engaged, props.error, props.failure].some(Boolean);
    return quiet && !props.advanced && !props.taskId && !props.destinations?.embedded && !props.text.trim();
}

/** What is typed, or the sentence that is open, is kept for this tab: leaving or a reload never loses it. */
function useKept(props: BeeInputProps, bee: ReturnType<typeof useBeeHome>) {
    const open = bee.asked || bee.queued || bee.failed || bee.held?.message || props.openSentence || '';
    const kept = props.text.trim() ? props.text : open;
    const { keep } = props;
    useEffect(() => { if (keep) keepSentence('home', kept); }, [keep, kept]);
}

/** The sentence that could not be read, or worked out, with what to do about it. */
function failureOf(props: BeeInputProps, bee: ReturnType<typeof useBeeHome>): NonNullable<BeeInputProps['failure']> {
    if (bee.failed) return { sentence: bee.failed, retry: () => { void bee.submit(bee.failed); }, drop: bee.dropFailed };
    return props.failure ?? { sentence: '', retry: () => {}, drop: () => {} };
}

/** Escape in Bee's part of the page, unless something in it (a menu, a field) took it. */
function useEscape(act: (() => void) | undefined) {
    const box = useRef<HTMLDivElement>(null);
    const escape = useEffectEvent((e: KeyboardEvent) => {
        if (!act || e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        act();
    });
    useEffect(() => {
        const el = box.current;
        const listen = (e: KeyboardEvent) => escape(e);
        el?.addEventListener('keydown', listen);
        return () => el?.removeEventListener('keydown', listen);
    }, []);
    return box;
}

/** Under the box: an example to start from, or that there is no room for another assignment. */
function UnderBox({ props, idle }: { props: BeeInputProps; idle: boolean }) {
    const { edit, inputRef } = props;
    const activity = useContext(ActivitySlot);
    if (idle) return <>
        {props.atLimit ? <AtLimitLine count={props.maxItems ?? props.items.length} /> : <StartLine fill={(example) => { edit(example); inputRef.current?.focus(); }} />}
        {activity}
    </>;
    // Said before typing (the advanced home says it itself). The box stays open: it is also how an assignment is paused, changed or asked about.
    return props.atLimit && !props.advanced && !props.taskId ? <AtLimitLine count={props.maxItems ?? props.items.length} /> : null;
}

/** Which box this is: the home's own, or the one of the form with the editable preview. */
const boxIds = (advanced: boolean | undefined) => (advanced
    ? { id: 'cowork-bee-message', testId: 'cowork-bee-message' } : { id: 'cowork-brief', testId: 'cowork-brief-input' });

export default function CoworkBeeInput(props: BeeInputProps) {
    const { text, edit, inputRef, error, destinations, onEscape } = props;
    const bee = useBeeHome(props);
    const { choices, surface, notice, busy, queued, responses, asked } = bee;
    useHomeTransfer(props, bee.receive);
    useKept(props, bee);
    const failure = failureOf(props, bee);
    const idle = showsStart(props, bee);
    const { t } = useTranslation();
    const dialog = useEscape(busy && asked ? bee.stop : onEscape);
    return <div ref={dialog} className="cowork-bee-dialog">
        {!destinations?.embedded && <div className="cowork-welcome-orb"><CoworkOrb tone={busy ? 'thinking' : 'rest'} {...props.orb} /></div>}
        {idle && !props.atLimit && <h2 className="m-0 text-center text-[clamp(1.125rem,3cqw,1.5rem)] font-semibold tracking-tight text-[var(--ui-text)]">
            {t('cowork_guide.heading', 'What would you like Bee to do?')}
        </h2>}
        <HasTaskOrb.Provider value><div className="cowork-home-context">
            {props.children}
            {choices && <TaskChoices choices={choices} pick={bee.pick} empty={destinations?.emptyTasks} />}
            {surface && destinations?.[surface]}
            <YouAsked asked={asked} failed={failure.sentence} busy={busy} stop={bee.stop} />
            <HeldAnswer sentence={bee.held?.message} goOn={bee.goOn} />
            <BeeNotes error={error} notice={notice} queued={!!queued} />
            <AfterFailure failed={failure.sentence} retry={failure.retry} yourself={failure.yourself}
                edit={() => { edit(failure.sentence); failure.drop(); inputRef.current?.focus(); }} />
            <AnswerOptions responses={responses} busy={busy} submit={bee.chooseResponse} />
        </div></HasTaskOrb.Provider>
        <div className="cowork-conversation" data-bee-pending={Boolean(queued)}>
            <TaskMessageInput text={text} setText={edit} inputRef={inputRef} send={() => { void bee.submit(); }} busy={busy || !!queued}
                {...boxIds(props.advanced)} maxLength={4000} />
        </div>
        <UnderBox props={props} idle={idle} />
    </div>;
}
