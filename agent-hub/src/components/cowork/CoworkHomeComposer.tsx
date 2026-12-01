/**
 * The home composer: from a sentence to an assignment. In the orb view (`guided`) Bee reads the sentence and reads back
 * what she understood (./CoworkReadback.tsx); one button then creates the assignment, and its steps are made and tested
 * on the server while the home follows that (./CoworkHomeSetup.tsx). A sentence that leaves out what the work needs
 * (which source, which table, for whom) is asked about first (./CoworkConfirmCard.tsx). Every way out, Stop, Escape,
 * "Change my request", a refusal, puts the sentence back in the box.
 *
 * Without `guided` it is the form with the editable preview: a fixed task whose brief says everything is created and
 * tested directly, and editing the sentence while the card is open reads it again, a moment after the last keystroke;
 * the card's rows follow it, except the ones the owner already changed by hand (`choices`, kept here so they outlive
 * the draft). An emptied box closes the card.
 *
 * A sentence handed over by "Make it a task" in the chat (./coworkHandedBrief.ts) fills the box once, set to run every
 * week on the day it was asked; a template's sentence (`seed`) fills it too, after what is already typed there.
 */
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import CoworkBeeInput, { type HomeDestinations } from './CoworkBeeInput';
import CoworkStepPicker from './CoworkStepPicker';
import CoworkExistingTasks, { ExistingSubmit, useExistingTaskAction } from './CoworkExistingTasks';
import { type ExampleId, useExampleAccess } from './coworkExampleAccess';
import CoworkExamples from './CoworkExamples';
import CoworkConfirmCard from './CoworkConfirmCard';
import { useMayHaveSteps } from './useMayHaveSteps';
import CoworkSurface from './CoworkSurface';
import CoworkActivity, { setupActivity } from './CoworkActivity';
import CoworkHomeSetup, { type SetupActions } from './CoworkHomeSetup';
import CoworkReadback from './CoworkReadback';
import { canTestDraft, confirmView, isClockPayload, missingDestination, needsScheduleAnswer, startPayload, type ConfirmChoices } from './coworkConfirmModel';
import { takeHandedBrief } from './coworkHandedBrief';
import { keptSentence } from './coworkHomeDraft';
import { appendAppSeed } from './coworkSeed';
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CARD, LINK_BUTTON, META } from './coworkUi';
import useCoworkComposer, { type CoworkDraft, type UseCoworkComposerReturn } from './useCoworkComposer';
import useCoworkApps from './useCoworkApps';
import type { TaskSetup } from './useTaskSetup';
import CoworkModelPicker from './CoworkModelPicker';
import useModelTierSelection from '@/hooks/useModelTierSelection';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import type { CoworkItem, CoworkPayload, CoworkTriggerPayload } from '@/api/cowork.types';

export interface CoworkHomeComposerProps {
    guided?: boolean;
    children?: ReactNode;
    readyTask?: Pick<TaskSetup, 'id' | 'title'> | null;
    destinations?: HomeDestinations;
    openTask?: (id: string) => void;
    items?: CoworkItem[];
    onAskTask?: (id: string, message: string, shared?: boolean) => void;
    /** No room for another task: the box says so instead of offering to read the sentence. */
    atLimit: boolean;
    maxItems: number;
    stepTypes?: string[];
    /** A sentence to put in the box (a template's), with a counter so the same one can be put twice. */
    seed?: import('./coworkSheetPanels').ComposerSeed | null;
    onTemplates: () => void;
    /** A task was created, from this sentence: set up and test its steps. */
    onCreated: (item: CoworkItem, sentence: string) => void;
    /** The task whose set-up the home follows, if any: going on, ready, or ended without steps. */
    setup: TaskSetup | null;
    /** What can be done with that set-up; the way back to the box comes from here. */
    setupActions?: Omit<SetupActions, 'reword'> & { remove: () => void };
    /** Keep what is typed or open for this tab. */
    keep?: boolean;
}

/** How long after the last keystroke an edited sentence is read again. */
const REREAD_MS = 700;
const RETRY_MS = 200;

/**
 * Reading an edited sentence again, a moment after the last keystroke. `edit` is called with every change while the
 * card is open; `waiting` says a read is due or on the go. A read that is still running is waited for, so the last
 * text is always the one that is read.
 */
function useReread(cowork: UseCoworkComposerReturn, modelTier: string | undefined) {
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const now = useRef({ submitting: cowork.submitting, submit: cowork.submit, modelTier });
    useEffect(() => { now.current = { submitting: cowork.submitting, submit: cowork.submit, modelTier }; });
    const [waiting, setWaiting] = useState(false);
    const stop = useCallback(() => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        setWaiting(false);
    }, []);
    useEffect(() => stop, [stop]);
    const edit = useCallback((text: string) => {
        if (timer.current) clearTimeout(timer.current);
        setWaiting(true);
        const read = () => {
            if (now.current.submitting) { timer.current = setTimeout(read, RETRY_MS); return; }
            timer.current = null;
            setWaiting(false);
            void now.current.submit(text, { modelTier: now.current.modelTier });
        };
        timer.current = setTimeout(read, REREAD_MS);
    }, []);
    return { edit, stop, waiting };
}

function canRead(text: string, atLimit: boolean, cowork: UseCoworkComposerReturn) {
    return !!text.trim() && !atLimit && !cowork.draft && !cowork.submitting;
}

function showExamples(atLimit: boolean, text: string, cowork: UseCoworkComposerReturn) {
    return !atLimit && !text && !cowork.draft;
}

/** Start the held test once all required choices are known. */
function useQuickTest(advanced: boolean, choices: ConfirmChoices, setStarting: (value: boolean) => void) {
    const mayTest = useMayHaveSteps();
    const quick = mayTest && !advanced;
    const { availableApps } = useCoworkApps();
    const prepareTest = (draft: CoworkDraft, sentence: string): CoworkPayload | null => {
        if (!draft.spec || draft.spec.clarification || !canTestDraft(draft.payload)) return null;
        const view = confirmView(draft, choices, sentence, availableApps.filter(app => !app.isStep));
        if (missingDestination(draft, view, choices) || (!choices.schedule && needsScheduleAnswer(draft))) return null;
        const payload = startPayload(view, true);
        if (!isClockPayload(payload)) return null;
        setStarting(true);
        return payload;
    };
    return { quick, prepareTest };
}

function useBriefSeed(seed: CoworkHomeComposerProps['seed'], setText: (value: string) => void, close: () => void) {
    const box = useRef<HTMLTextAreaElement>(null);
    // A new seed fills the box (state from a newer input, set while rendering); the focus follows it after.
    const [seeded, setSeeded] = useState(seed);
    if (seed !== seeded) {
        setSeeded(seed);
        // A request another page passes along is no sentence for the box, and leaves an open draft alone.
        if (seed && !seed.takeAction) { setText(seed.text); close(); }
    }
    useEffect(() => { if (seeded && !seeded.takeAction) box.current?.focus({ preventScroll: true }); }, [seeded]);

    return box;
}

function useTaskBrief({ guided, atLimit, seed = null, onCreated }: CoworkHomeComposerProps) {
    const [handed] = useState(takeHandedBrief);
    const [text, setText] = useState(handed.brief);
    const [choices, setChoices] = useState<ConfirmChoices>({});
    const [advanced, setAdvanced] = useState(false);
    const [starting, setStarting] = useState(false);
    const { selectedTier, setSelectedTier, modelTiers } = useModelTierSelection({ storageKey: 'coworkPreferredTier', legacyStorageKey: 'coworkTier', defaultTier: 'thinking', taskType: 'automation' });
    const cowork = useCoworkComposer({ confirm: true, weeklyOn: handed.weekday });
    const { stop, ...reread } = useReread(cowork, selectedTier);
    const { reset } = cowork;
    const close = useCallback(() => { stop(); setChoices({}); setAdvanced(false); reset(); }, [stop, reset]);

    const box = useBriefSeed(seed, setText, close);
    const ready = canRead(text, atLimit, cowork);
    // What the sentence on its way in says, for what is created from it.
    const reading = useRef(text);
    const { quick, prepareTest } = useQuickTest(!guided && advanced, choices, setStarting);
    const pending = useRef(false);
    const perform = async (request: () => Promise<CoworkItem | null>) => {
        if (pending.current) return;
        pending.current = true;
        try {
            const item = await request();
            if (item) { setText(''); setAdvanced(false); setChoices({}); onCreated(item, reading.current); }
        } finally {
            pending.current = false;
            setStarting(false);
        }
    };
    const submitBrief = (sentence: string) => {
        reading.current = sentence;
        // In the orb view nothing is made before its readback.
        return perform(() => cowork.submit(sentence, {
            modelTier: selectedTier,
            prepareTest: quick && !guided ? draft => prepareTest(draft, sentence) : undefined,
        }));
    };
    const go = (sentence = text) => { if (canRead(sentence, atLimit, cowork)) { setText(sentence); void submitBrief(sentence); } };
    const clarify = (detail: string) => {
        const sentence = text.trimEnd() + '\n' + detail;
        stop();
        setText(sentence);
        void submitBrief(sentence);
    };
    const edit = (next: string) => {
        setText(next);
        if (next.trim()) { if (cowork.draft) reread.edit(next); }
        else close();
    };
    const start = (payload: CoworkPayload | CoworkTriggerPayload) => perform(() => {
        stop();
        setStarting(true);
        return cowork.start(payload.agentId ? payload : { ...payload, modelTier: selectedTier });
    });

    /** Stop what is open (a reading, a question, the readback) and hand its sentence back. */
    const abandon = () => { pending.current = false; const sentence = text; setText(''); close(); return sentence; };

    return { abandon, advanced, setAdvanced, text, box, choices, setChoices, selectedTier, setSelectedTier, modelTiers, cowork, reread, starting,
        quick, ready, go, edit, clarify, start, close, setText };
}

function BriefEditor({ review, children, t }: { review: boolean; children: ReactNode; t: TranslateFn }) {
    return <details open={!review} className={review ? 'rounded-lg border border-[var(--border-subtle)]' : ''}>
        <summary className={review ? 'cursor-pointer px-4 py-2.5 text-[13px] font-medium' : 'hidden'}>
            {t('cowork_home.activity.edit_brief', 'Edit assignment instructions')}
        </summary>
        {children}
    </details>;
}

interface EditorProps { props: CoworkHomeComposerProps; brief: ReturnType<typeof useTaskBrief>; t: TranslateFn }

function BriefForm({ props: { atLimit, stepTypes, items = [], onAskTask }, brief, t }: EditorProps) {
    const { advanced, setAdvanced, text, box, selectedTier, setSelectedTier, modelTiers, cowork, quick, ready, go, edit } = brief;
    const action = useExistingTaskAction(items, text, cowork.draft ? undefined : onAskTask);
    const submit = action.editing ? action.submit : () => go();
    return <BriefEditor review={!!cowork.draft} t={t}>
        <form className={`${CARD} overflow-hidden flex flex-col focus-within:ring-2 focus-within:ring-[var(--focus-ring)]`} data-tour="cowork-composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <label htmlFor="cowork-brief" className="px-4 pt-4 sm:px-5 text-[13px] font-semibold text-[var(--text-secondary)]">{t('cowork_home.brief_label', 'Assignment instructions')}</label>
            <textarea
                id="cowork-brief"
                ref={box}
                rows={4}
                value={text}
                data-testid="cowork-brief-input"
                onChange={(e) => edit(e.target.value)}
                onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); submit(); } }}
                // An example, said as one and in the faint ink, so an empty box never reads as filled in.
                placeholder={t('cowork_clarity.for_example', 'For example: {example}', { example: t('cowork_home.brief_placeholder', 'Every Monday at 09:00, summarise last week’s meetings and send it to me') })}
                className="w-full px-4 pt-2 pb-4 sm:px-5 min-h-32 max-h-[50vh] [field-sizing:content] overflow-y-auto resize-y border-0 bg-transparent text-[16px] leading-6 text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
            />
            <div className="grid grid-cols-[1fr_auto] items-start gap-2 border-t border-[var(--border-subtle)] px-4 py-2">
                <details className="min-w-0" open={advanced} onToggle={(e) => setAdvanced(e.currentTarget.open)}>
                    <summary className="w-fit cursor-pointer py-2 text-[13px] text-[var(--text-secondary)]">{t('cowork_overview.advanced', 'Advanced')}</summary>
                    {!atLimit && <CoworkStepPicker types={stepTypes} t={t} onPick={(label) => {
                        edit([text.trimEnd(), t('cowork_home.use_step', 'Use the {step} step.', { step: label })].filter(Boolean).join('\n'));
                        box.current?.focus();
                    }} />}
                    {Object.keys(modelTiers).length > 0 && <CoworkModelPicker tiers={modelTiers} value={selectedTier} onChange={setSelectedTier} t={t} />}
                </details>
                {action.editing && <div className="flex flex-wrap justify-end items-center gap-2">
                    <button type="button" className={LINK_BUTTON} disabled={!ready} onClick={() => go()}>{t('cowork_home.existing.create_new', 'Create a new assignment')}</button>
                    <ExistingSubmit action={action} />
                </div>}
                {!action.editing && !cowork.draft && <button type="submit" className={BUTTON_PRIMARY} data-testid="cowork-continue" disabled={!ready}>{quick ? t('cowork_home.confirm.set_up', 'Set up and test') : t('cowork_home.show_understood', 'Preview assignment')}</button>}
            </div>
        </form>
        <CoworkExistingTasks action={action} />
    </BriefEditor>;
}

function TaskHeading({ welcome, t }: { welcome: boolean; t: TranslateFn }) {
    return <>
            <h1 id="cowork-ask-heading" className={welcome ? 'm-0 text-center text-[24px] sm:text-[28px] leading-tight tracking-tight font-semibold text-[var(--text-primary)]' : 'sr-only'}>
                {t('cowork_home.ask', 'What should be done for you?')}
            </h1>
    </>;
}

function useExamplePicker(offerExamples: boolean) {
    const [example, selectExample] = useState<ExampleId | null>(null);
    const [templatesOpen, setTemplatesOpen] = useState(false);
    const access = useExampleAccess(offerExamples && templatesOpen);
    const askingExample = offerExamples && example !== null && access.ids.has(example);
    return { example, selectExample, access, askingExample, setTemplatesOpen };
}

/** In the orb view: the question the work cannot do without, else the readback. */
function GuidedReview({ brief, draft, toBox, t }: { brief: ReturnType<typeof useTaskBrief>; draft: CoworkDraft; toBox: () => void; t: TranslateFn }) {
    const { choices, setChoices, cowork, reread, clarify, start, text, modelTiers, selectedTier, setSelectedTier } = brief;
    const steps = useMayHaveSteps();
    const { availableApps } = useCoworkApps();
    const catalogue = availableApps.filter(app => !app.isStep);
    const rereading = reread.waiting || cowork.submitting;
    const model = { tiers: modelTiers, value: selectedTier, onChange: setSelectedTier };
    const onChoose = (change: Partial<ConfirmChoices>) => setChoices((was) => ({ ...was, ...change }));
    const onStart = (payload: CoworkPayload | CoworkTriggerPayload) => { void start(payload); };
    const clarification = !!draft.spec?.clarification;
    if (clarification || missingDestination(draft, confirmView(draft, choices, text, catalogue), choices)) {
        // Answered one by one: the answer goes into the readback, so none of them starts anything.
        return <>
            <p className={`m-0 mb-2 text-center ${META}`} data-testid="cowork-you-asked">{t('cowork_clarity.you_asked', 'You asked: {sentence}', { sentence: text })}</p>
            <CoworkConfirmCard guided advanced={!clarification} onAdvanced={() => {}} cowork={cowork} sentence={text} choices={choices} onChoose={onChoose}
                rereading={rereading} onStart={onStart} onClarify={clarify} onCancel={toBox} model={model} />
        </>;
    }
    return <CoworkReadback draft={draft} sentence={text} choices={choices} onChoose={onChoose} steps={steps} catalogue={catalogue} model={model}
        rereading={rereading} error={cowork.error} onStart={onStart} onReword={toBox} />;
}

function TaskReviewEditor({ props, brief, t }: EditorProps) {
    const { atLimit, maxItems, onTemplates, guided } = props;
    const offerExamples = !guided && showExamples(atLimit, brief.text, brief.cowork);
    const { example, selectExample, access, askingExample, setTemplatesOpen } = useExamplePicker(offerExamples);
    const { setAdvanced, box, choices, setChoices, cowork, reread, clarify, start, close, setText } = brief;
    const advanced = !guided && brief.advanced;
    return (
        <section data-cowork-engaged={askingExample} className="flex flex-col gap-4">
            {!props.guided && <TaskHeading welcome={!cowork.draft && !askingExample} t={t} />}
            {!props.guided && !askingExample && (!cowork.draft || advanced) && <BriefForm props={props} brief={brief} t={t} />}
            {offerExamples && <details onToggle={event => setTemplatesOpen(event.currentTarget.open)}><summary className={askingExample ? 'hidden' : 'w-fit cursor-pointer text-[13px] text-[var(--text-secondary)]'}>{t('cowork_home.from_template', 'Start from a template')}</summary>
                <CoworkExamples key={JSON.stringify([Array.from(access.ids), access.mail.map(app => app.id), access.tables.map(table => table.id)])} access={access} selected={example} select={selectExample} onPick={(brief) => { setText(brief); setChoices({}); box.current?.focus(); }} t={t} />
                {!askingExample && <button className={LINK_BUTTON} onClick={onTemplates}>{t('cowork_home.activity.all_templates', 'All templates')}</button>}
            </details>}
            {atLimit && <p role="status" className={META}>{t('cowork_home.at_limit', 'You have {count} assignments, the most you can have. Delete one to add another.', { count: maxItems })}</p>}
            {cowork.draft && (
                <CoworkConfirmCard
                    guided={props.guided} model={{ tiers: brief.modelTiers, value: brief.selectedTier, onChange: brief.setSelectedTier }} advanced={advanced} onAdvanced={() => setAdvanced(!advanced)} cowork={cowork} sentence={brief.text} choices={choices} rereading={reread.waiting || cowork.submitting}
                    onChoose={(change) => setChoices((was) => ({ ...was, ...change }))}
                    onClarify={clarify}
                    onStart={(payload) => { void start(payload); }} onCancel={close}
                />
            )}
        </section>
    );
}

function useHomeMessage(text: string, seed: CoworkHomeComposerProps['seed']) {
    const [message, setMessage] = useState(text);
    const [previousSeed, setPreviousSeed] = useState(seed);
    if (previousSeed !== seed) {
        setPreviousSeed(seed);
        // What is being typed stays: a sentence that is handed over comes after it, a request is none.
        if (seed && !seed.takeAction) setMessage(was => was.trim() === seed.text.trim() ? was : appendAppSeed(was, seed.text));
    }
    return {message, setMessage};
}

type Activity = ComponentProps<typeof CoworkActivity> | null;

/** What Bee does for the sentence on its way to an assignment: read it, or create it. */
function briefActivity({ brief, t }: Pick<EditorProps, 'brief' | 't'>): Activity {
    if (brief.starting) return { work: { action: 'creating', apps: brief.cowork.draft?.payload.enabledApps }, message: t('cowork_home.activity.creating', 'I’m putting your assignment together.') };
    if (brief.cowork.submitting && !brief.cowork.draft) return { tone: 'thinking', message: brief.quick ? t('cowork_home.activity.thinking', 'I’m working out what your assignment needs.') : t('cowork_home.activity.preview', 'I’m preparing an outline for you to review.') };
    return null;
}

/** The set-up the home shows: not while a new sentence is being worked out or waits for its readback. */
const shownSetup = ({ props: { setup }, brief }: EditorProps): TaskSetup | null =>
    (brief.starting || brief.cowork.submitting || brief.cowork.draft ? null : setup);

/** Bee at work on the sentence: what was asked, how long it takes, and how to stop it. */
function Working({ activity, brief, toBox, t }: { activity: NonNullable<Activity>; brief: ReturnType<typeof useTaskBrief>; toBox: () => void; t: TranslateFn }) {
    return <CoworkActivity {...activity}>
        <div className="grid justify-items-center gap-2">
            {brief.text.trim() && <p className={`m-0 text-center ${META}`} data-testid="cowork-you-asked">{t('cowork_clarity.you_asked', 'You asked: {sentence}', { sentence: brief.text.trim() })}</p>}
            {!brief.starting && <button type="button" className={BUTTON_SECONDARY} onClick={toBox}>{t('cowork_home_flow.stop', 'Stop')}</button>}
        </div>
    </CoworkActivity>;
}

function homeDetails(editor: EditorProps, activity: Activity, setup: TaskSetup | null, toBox: (sentence?: string) => void) {
    const { brief, props, t } = editor;
    const { draft } = brief.cowork;
    if (activity) return props.guided ? <Working activity={activity} brief={brief} toBox={() => toBox()} t={t} /> : <CoworkActivity {...activity} />;
    if (setup) return <SetupScene setup={setup} props={props} toBox={toBox} />;
    if (props.readyTask) return <p role="status">{t('cowork_home.activity.finish_turn', 'Your next message will go to “{title}”.', {title: props.readyTask.title})}</p>;
    if (props.guided && draft) return <GuidedReview brief={brief} draft={draft} toBox={() => toBox()} t={t} />;
    return props.guided ? null : <TaskReviewEditor {...editor} />;
}

const NO_ACTIONS: NonNullable<CoworkHomeComposerProps['setupActions']> = { stop: () => {}, again: () => {}, open: () => {}, aside: () => {}, remove: () => {}, removeError: null };

function SetupScene({ setup, props, toBox }: { setup: TaskSetup; props: CoworkHomeComposerProps; toBox: (sentence?: string) => void }) {
    const { remove, ...actions } = props.setupActions ?? NO_ACTIONS;
    return <CoworkHomeSetup setup={setup} item={props.items?.find(item => item.id === setup.id)}
        actions={{ ...actions, aside: () => { actions.aside(); toBox(''); }, reword: () => { remove(); toBox(setup.sentence); } }} />;
}

function activityOrb(activity: Activity, setup: TaskSetup | null, draft: CoworkDraft | null, t: TranslateFn) {
    const shown = activity ?? (setup?.status === 'running' ? setupActivity(setup.phase, t, setup.step, setup.apps, setup.flow) : null);
    if (shown) return { work: shown.work, tone: shown.tone ?? 'thinking' as const, activity: shown.message };
    if (draft || setup) return { work: { action: 'ask' as const }, tone: 'rest' as const };
}

function draftContext(draft: CoworkDraft | null, text: string) {
    if (!draft) return;
    return JSON.stringify({ pendingDraft: text.slice(0, 2200), title: draft.payload.title,
        question: draft.spec?.clarification?.question, schedule: draft.payload.repeatInterval, destination: draft.spec?.missingTarget });
}

function useOpenAfterTyping({readyTask, openTask}: CoworkHomeComposerProps, input: React.RefObject<HTMLTextAreaElement | null>, message: string) {
    useEffect(() => {
        if (!readyTask || message.trim() || !input.current) return;
        if (!input.current.closest('[hidden], [data-bee-pending=true], [data-dictating=true], [data-bee-embedded=true]')) openTask?.(readyTask.id);
    }, [readyTask, openTask, input, message]);
}

/** One input per surface: the home, or the embedded page Bee opened. */
function inputKey(props: CoworkHomeComposerProps): string {
    return (props.destinations?.embedded ? props.destinations.context : undefined) ?? 'home';
}

/** The assignment the input talks about: the one being set up, or the one just made. One that ended without steps is none. */
function openTaskId(props: CoworkHomeComposerProps, setup: TaskSetup | null) {
    const shown = setup && (setup.status === 'running' || setup.status === 'ready') ? setup.id : undefined;
    return shown ?? (setup ? undefined : props.readyTask?.id);
}

/**
 * Under the orb: what Bee is working on or showing; while writing, the page's own content. When what had the focus is
 * gone (a button that was pressed), the next scene takes it, so the keyboard never starts again at the top of the page.
 */
function ComposerScene({ scene, details, children }: { scene: string; details: ReactNode; children?: ReactNode }) {
    const write = scene === 'write';
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (document.activeElement === document.body && box.current && !box.current.closest('[hidden]')) box.current.focus({ preventScroll: true });
    }, [scene]);
    return <>
        {details && <div ref={box} tabIndex={-1} className="outline-none" data-cowork-engaged={!write}><CoworkSurface scene={scene}>{details}</CoworkSurface></div>}
        {write && children}
    </>;
}

function sceneOf(activity: Activity, setup: TaskSetup | null, draft: CoworkDraft | null): string {
    if (activity) return 'working';
    if (setup) return `setup-${setup.status}`;
    return draft ? 'review' : 'write';
}

/** The sentence Bee has outside the box: being worked out, waiting for its readback, or refused. */
const openSentenceOf = (brief: ReturnType<typeof useTaskBrief>): string =>
    (brief.cowork.draft || brief.cowork.submitting || brief.starting || brief.cowork.error ? brief.text.trim() : '');

/** A reading that was refused before there was a draft: the sentence stays in sight. */
function failureOf({ props, brief }: EditorProps) {
    const { error, draft, submitting } = brief.cowork;
    if (!props.guided || !error || draft || submitting || !brief.text.trim()) return null;
    return { sentence: brief.text.trim(), retry: () => brief.go(brief.text), drop: () => { brief.abandon(); } };
}

/** The box, and the way an open sentence goes back into it. */
function useHomeBox(props: CoworkHomeComposerProps, brief: ReturnType<typeof useTaskBrief>) {
    const { guided, keep, seed } = props;
    const {message, setMessage} = useHomeMessage(guided ? brief.text || (keep ? keptSentence('home') : '') : '', guided ? seed : undefined);
    const input = useRef<HTMLTextAreaElement>(null);
    const toBox = (sentence?: string) => {
        const back = sentence ?? brief.abandon();
        setMessage(was => was.trim() ? was : back);
        input.current?.focus();
    };
    return { message, setMessage, input, toBox };
}

export default function CoworkHomeComposer(props: CoworkHomeComposerProps) {
    const { t } = useTranslation();
    const brief = useTaskBrief(props);
    const editor = {props, brief, t};
    const { message, setMessage, input, toBox } = useHomeBox(props, brief);
    const { draft, submitting, error } = brief.cowork;
    useOpenAfterTyping(props, input, message);
    const activity = briefActivity(editor);
    const setup = shownSetup(editor);
    const details = homeDetails(editor, activity, setup, toBox);
    const open = !!props.guided && !brief.starting && (!!draft || submitting);
    return <CoworkBeeInput key={inputKey(props)} advanced={!props.guided} seed={props.seed} text={message} edit={setMessage} go={brief.go}
        inputRef={input} orb={activityOrb(activity, setup, draft, t)} preparing={submitting} taskId={openTaskId(props, setup)}
        pendingDraft={draftContext(draft, brief.text)} onRefine={draft ? brief.clarify : undefined} onEscape={open ? () => toBox() : undefined}
        openSentence={openSentenceOf(brief)} engaged={!!details} failure={failureOf(editor)} keep={props.keep}
        destinations={props.destinations} tier={brief.selectedTier} items={props.items ?? []}
        ask={props.onAskTask} open={props.openTask} error={props.guided && draft ? null : error} atLimit={props.atLimit} maxItems={props.maxItems}>
        <ComposerScene scene={sceneOf(activity, setup, draft)} details={details}>{props.children}</ComposerScene>
    </CoworkBeeInput>;
}
