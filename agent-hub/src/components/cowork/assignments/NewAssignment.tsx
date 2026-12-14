/**
 * "New assignment" (proposal 5.4), a page of Cowork at /app/cowork/new, in three steps:
 *
 *   1. Describe: one text box, or an example to start from;
 *   2. Review: Bee says back what it will do, when, what it reads and what it sends or changes (./AssignmentReview.tsx);
 *   3. Test the fixed steps, or explicitly enable a live assignment without a test.
 *
 * A sentence handed over from chat ("Make this an assignment", ../makeAssignment.ts) is read at once, so the page
 * opens at step 2. Reading the sentence is Cowork's composer (../useCoworkComposer.ts with `confirm`): nothing is
 * created before step 3. What the member changed on the review (the name, the time, who gets it) stays theirs when the
 * sentence is read again; the sentence itself is kept for this tab (../coworkHomeDraft.ts). The step is in the address
 * (`?step=review`), so the browser's Back goes one step back.
 */
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentProps } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { ItemPage } from '@/ui/PageTemplates';
import { PageHeader } from '@/ui/PageHeader';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import useModelTierSelection from '@/hooks/useModelTierSelection';
import CoworkBriefOptions, { withStep } from '../CoworkBriefOptions';
import useCoworkList from '../useCoworkList';
import { useMayHaveSteps } from '../useMayHaveSteps';
import { confirmView, isClockPayload, missingDestination, needsScheduleAnswer, scheduleInputs, startPayload, type ConfirmChoices } from '../coworkConfirmModel';
import { takeHandedBrief } from '../coworkHandedBrief';
import { keepSentence, keptSentence } from '../coworkHomeDraft';
import type { CoworkSheetPanelProps, HomeBrief } from '../coworkSheetPanels';
import useCoworkApps from '../useCoworkApps';
import useCoworkComposer, { type CoworkDraft } from '../useCoworkComposer';
import type { CoworkPayload, CoworkTriggerPayload } from '@/api/cowork.types';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useAddressPart } from '../useAddressPart';
import AssignmentReview from './AssignmentReview';
import LiveAssignment from './LiveAssignment';
import { useDeliveryReview } from '../useDeliveryReview';
import { useStartGuard } from '../useStartGuard';
import AssignmentTestStep from './AssignmentTestStep';
import ExampleChips from './ExampleChips';
import { FIELD, MUTED, PANEL } from './assignmentUi';
import useAssignmentTest from './useAssignmentTest';

type Step = 'describe' | 'review' | 'test';
const STEPS: Step[] = ['describe', 'review', 'test'];
const stepOf = (value: string | null): Step => STEPS.find((step) => step === value) ?? 'describe';

function stepName(step: Step, t: TranslateFn): string {
    if (step === 'describe') return t('assignments.step.describe', 'Describe');
    if (step === 'review') return t('assignments.step.review', 'Review');
    return t('assignments.step.test', 'Test');
}

function StepIndicator({ step, live, t }: { step: Step; live: boolean; t: TranslateFn }) {
    const at = STEPS.indexOf(step);
    return (
        <ol className="cowork-progress" aria-label={t('assignments.steps_label', 'Steps')}>
            {STEPS.map((s, i) => (
                <li key={s} aria-current={s === step ? 'step' : undefined} data-done={i < at}>
                    <span aria-hidden="true">{i < at ? <Check size={16} /> : i + 1}</span>
                    {live && s === 'test' ? t('cowork_home.confirm.start_ai', 'Start') : stepName(s, t)}
                </li>
            ))}
        </ol>
    );
}

/** A question Bee has before it can show the review: the composer's own, or where a result should go. */
function questionOf(draft: CoworkDraft, t: TranslateFn): { question: string; options: string[] } | null {
    if (draft.spec?.clarification) return draft.spec.clarification;
    const target = draft.spec?.missingTarget;
    if (target === 'folder') return { question: t('assignments.ask.folder', 'Which folder should the files go to?'), options: [] };
    if (target === 'table') return { question: t('assignments.ask.table', 'Which table should the rows go to?'), options: [] };
    return null;
}

function Question({ question, options, busy, error, onAnswer, onBack }: {
    question: string; options: string[]; busy: boolean; error: string | null; onAnswer: (answer: string) => void; onBack: () => void;
}) {
    const { t } = useTranslation();
    const [answer, setAnswer] = useState('');
    return (
        <section className={`${PANEL} flex flex-col gap-3 p-4 sm:p-6`} data-testid="assignment-question">
            <h2 tabIndex={-1} className="m-0 text-[length:var(--ui-text-lg)] font-semibold outline-none">{t('assignments.ask.heading', 'Bee has a question')}</h2>
            <p className="m-0">{question}</p>
            {options.length > 0 && <div className="flex flex-wrap gap-2">{options.map((o) => <Button key={o} size="sm" variant="secondary" disabled={busy} onClick={() => onAnswer(o)}>{o}</Button>)}</div>}
            <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (answer.trim()) onAnswer(answer.trim()); }}>
                <Button variant="secondary" onClick={onBack}>{t('assignments.back', 'Back')}</Button>
                <label className="min-w-0 flex-1"><span className="sr-only">{question}</span>
                    <input className={FIELD} value={answer} maxLength={300} onChange={(e) => setAnswer(e.target.value)} />
                </label>
                <Button type="submit" variant="primary" busy={busy} disabled={!answer.trim()}>{t('assignments.ask.answer', 'Answer')}</Button>
            </form>
            {error && <Banner tone="danger" message={error} />}
        </section>
    );
}

type Model = Pick<ComponentProps<typeof CoworkBriefOptions>, 'tiers' | 'tier' | 'onTier'>;

function Describe({ text, setText, busy, error, onNext, onCancel, limit, stepTypes, model }: {
    text: string; setText: (text: string) => void; busy: boolean; error: string | null; onNext: () => void; onCancel: () => void;
    /** The most assignments there can be, when the member already has that many. */
    limit: number | null; stepTypes?: string[]; model: Model;
}) {
    const { t } = useTranslation();
    const atLimit = limit !== null;
    return (
        <form className={`${PANEL} flex flex-col gap-4 p-4 sm:p-6`} onSubmit={(e) => { e.preventDefault(); onNext(); }} data-testid="assignment-describe" data-tour="cowork-composer">
            <div className="flex flex-col gap-1">
                <label htmlFor="assignment-brief" className="cowork-setup-heading">{t('assignments.describe.label', 'What should Bee do for you?')}</label>
                <p id="assignment-hint" className={MUTED}>{t('assignments.describe.hint', 'Say what Bee should do, when, and who gets the result. One or two sentences is enough.')}</p>
            </div>
            {atLimit && <p role="status" className={MUTED} data-testid="assignment-at-limit">{t('cowork_home.at_limit', 'You have {count} assignments, the most you can have. Delete one to add another.', { count: limit })}</p>}
            <textarea id="assignment-brief" aria-describedby="assignment-hint" rows={4} maxLength={4000} className={`${FIELD} resize-y`} value={text} disabled={atLimit || busy} onChange={(e) => setText(e.target.value)}
                placeholder={t('cowork_guide.placeholder', 'For example, remind me every Friday at 16:00 to submit my hours.')} />
            {!atLimit && !busy && <>
                <div className="cowork-setup-tools">
                    {!text.trim() && <span className={MUTED}>{t('assignments.examples.heading', 'Start from an example')}</span>}
                    <CoworkBriefOptions stepTypes={stepTypes} onPickStep={(label) => setText(withStep(text, label, t))} t={t} {...model} />
                </div>
                {!text.trim() && <ExampleChips onPick={setText} />}
            </>}
            {error && <Banner tone="danger" message={error} />}
            <div className="cowork-wizard-actions">
                <Button variant="secondary" onClick={onCancel}>{t('assignments.cancel', 'Cancel')}</Button>
                <Button type="submit" variant="primary" busy={busy} disabled={!text.trim() || atLimit} data-testid="assignment-describe-next">{t('assignments.describe.next', 'Next: review')}<ArrowRight size={16} aria-hidden="true" /></Button>
            </div>
        </form>
    );
}

/** The sentence, what Bee read in it, and the member's own changes; the page moves to Review when a reading arrives. */
function useDraftOfSentence(modelTier: string, fromHome?: HomeBrief) {
    const [handed] = useState(takeHandedBrief);
    const [text, setText] = useState(() => fromHome?.text || handed.brief || keptSentence('new'));
    useEffect(() => {
        if (fromHome) fromHome.sync(text);
        else keepSentence('new', text);
    }, [text, fromHome]);
    const [choices, setChoices] = useState<ConfirmChoices>({});
    const [step, setStep] = useState<Step>('describe');
    // A step beyond the description needs what was read in it: a reload starts there again, with the sentence.
    const [confirmed, setConfirmed] = useState<CoworkPayload | CoworkTriggerPayload | null>(null);
    const inAddress = useAddressPart('/cowork/new', 'step', (value) => setStep(cowork.draft ? (value === 'test' && !confirmed ? 'review' : stepOf(value)) : 'describe'));
    const placed = useEffectEvent(() => inAddress(step === 'describe' ? null : step, STEPS.indexOf(step)));
    useEffect(() => placed(), [step]);
    const cowork = useCoworkComposer({ confirm: true, weeklyOn: handed.weekday });
    // A new reading of the sentence opens the review (state from a newer read, set while rendering).
    const [seen, setSeen] = useState(cowork.draft);
    if (cowork.draft !== seen) {
        setSeen(cowork.draft);
        if (cowork.draft) setStep((s) => (s === 'describe' ? 'review' : s));
        else if (step === 'review') setStep('describe');
    }
    const read = (sentence: string) => { void cowork.submit(sentence, { modelTier }); };
    // A sentence handed over from chat is read once, on arrival.
    const handedRead = useRef(false);
    const submit = cowork.submit;
    useEffect(() => {
        if (fromHome || handedRead.current || !handed.brief) return;
        handedRead.current = true;
        void submit(handed.brief);
    }, [fromHome, handed.brief, submit]);
    const edit = (value: string, clarify = false) => {
        setText(value);
        setConfirmed(null);
        if (!clarify && cowork.draft) cowork.reset();
    };
    return { text, edit, choices, setChoices, step, setStep, cowork, read, confirmed, setConfirmed };
}

/** The model the member chose, for an assignment Bee works out itself (one on a chosen agent keeps the agent's own). */
function withTier<P extends CoworkPayload | CoworkTriggerPayload>(payload: P, modelTier: string): P {
    return payload.agentId ? payload : { ...payload, modelTier };
}

/** What the review needs from a reading: the view, whether it gets fixed steps, and what is still asked. */
function reviewOf(draft: CoworkDraft | null, choices: ConfirmChoices, text: string, catalogue: ReadonlyArray<{ id: string; label: string }>, steps: boolean) {
    if (!draft) return null;
    const view = confirmView(draft, choices, text, catalogue);
    return {
        view,
        fixed: steps && (isClockPayload(view.payload) || !view.payload.agentId),
        known: scheduleInputs(draft),
        asksWhen: !choices.schedule && needsScheduleAnswer(draft),
        asksRecipient: missingDestination(draft, view, choices) === 'recipient',
    };
}

type Review = NonNullable<ReturnType<typeof reviewOf>>;

function ReviewStep({ review, unread, catalogue, onChoose, onBack, onNext }: {
    review: Review; unread: ComponentProps<typeof AssignmentReview>['unread']; catalogue: ReadonlyArray<{ id: string; label: string }>; onChoose: (change: Partial<ConfirmChoices>) => void; onBack: () => void; onNext: (payload: CoworkPayload | CoworkTriggerPayload) => void;
}) {
    const { t } = useTranslation();
    const { view, fixed, asksWhen, asksRecipient } = review;
    const delivery = useDeliveryReview(view, fixed);
    const [editing, setEditing] = useState(false);
    const guard = useStartGuard(asksWhen || editing ? null : view.payload);
    const blocked = editing || asksWhen || asksRecipient || delivery.blocked || !!unread?.busy || !view.title.trim() || !!guard.warning;
    return (
        <div className="flex flex-col gap-4">
            <AssignmentReview known={review.known} editing={editing} onEditing={setEditing} view={view} steps={fixed} asksWhen={asksWhen} asksRecipient={asksRecipient} unread={unread} catalogue={catalogue} onChoose={onChoose} onEditDescription={onBack} />
            {delivery.confirmation}
            {guard.warning && <p className={MUTED} role="alert">{guard.warning}</p>}
            <div className="cowork-wizard-actions">
                <Button variant="secondary" onClick={onBack}>{t('assignments.back', 'Back')}</Button>
                <Button variant="primary" disabled={blocked} onClick={() => { if (guard.check()) onNext(startPayload(delivery.reviewed, fixed)); }} data-testid="assignment-review-next">{fixed ? t('assignments.review.next', 'Next: test') : t('cowork_guide.next_start', 'Next, confirm start')}<ArrowRight size={16} aria-hidden="true" /></Button>
            </div>
        </div>
    );
}

/** The most assignments there can be, when there is no room for another one; the one this page made and tests is no other. */
function limitOf(list: ReturnType<typeof useCoworkList>['data'], made: boolean): number | null {
    if (!list || made) return null;
    return list.items.length >= list.maxItems ? list.maxItems : null;
}

/** Each step starts at its own heading (the description at its box), so the keyboard goes on from there. */
function useStepFocus(step: Step | 'question') {
    const page = useRef<HTMLDivElement>(null);
    const shown = useRef(step);
    useEffect(() => {
        if (shown.current === step) return;
        shown.current = step;
        page.current?.querySelector<HTMLElement>(step === 'describe' ? '#assignment-brief' : 'section h2')?.focus({ preventScroll: true });
    }, [step]);
    return page;
}

function StartStep({ confirmed, onCreated, test, setStep, open }: {
    confirmed: CoworkPayload | CoworkTriggerPayload; onCreated: (id: string) => void; test: ReturnType<typeof useAssignmentTest>;
    setStep: (step: Step) => void; open: CoworkSheetPanelProps['open'];
}) {
    const back = () => setStep('review');
    if (!confirmed.setup?.steps) return <LiveAssignment payload={confirmed} onBack={back} onCreated={onCreated} />;
    return <AssignmentTestStep payload={confirmed} state={test.state} turningOn={test.turningOn} turnOnError={test.turnOnError}
        onStart={() => { void test.start(confirmed); }} onTurnOn={() => { void test.turnOn(); }}
        onAgain={test.again} onStop={() => { void test.stop(); }} stopping={test.stopping} stopError={test.stopError}
        onBack={back} onReword={() => setStep('describe')} onOpen={(id) => open({ kind: 'task', id })} />;
}

function currentReview(step: Step, draft: CoworkDraft | null, t: TranslateFn) {
    return {
        question: draft && step === 'review' ? questionOf(draft, t) : null,
        unread: !!draft?.unread,
    };
}

export default function NewAssignment({ close, open, panel }: CoworkSheetPanelProps) {
    const { t } = useTranslation();
    const steps = useMayHaveSteps();
    const { availableApps } = useCoworkApps();
    const catalogue = useMemo(() => availableApps.filter((a) => !a.isStep), [availableApps]);
    const list = useCoworkList();
    const { selectedTier, setSelectedTier, modelTiers } = useModelTierSelection({ storageKey: 'coworkPreferredTier', legacyStorageKey: 'coworkTier', defaultTier: 'thinking', taskType: 'automation' });
    const fromHome = panel.kind === 'new' ? panel.fromHome : undefined;
    const { text, edit, choices, setChoices, step, setStep, cowork, read, confirmed, setConfirmed } = useDraftOfSentence(selectedTier, fromHome);
    const saved = () => { if (fromHome) fromHome.sync(''); else keepSentence('new', ''); };
    const openCreated = (id: string) => { saved(); open({ kind: 'task', id }); };
    const test = useAssignmentTest({
        fallback: t('assignments.test.failed', 'The test did not work. Open the assignment to see why.'),
        onSaved: saved,
        onExisting: openCreated,
        onTurnedOn: id => open({ kind: 'task', id }),
    });
    const limit = limitOf(list.data, !!test.again);
    const review = reviewOf(cowork.draft, choices, text, catalogue, steps);
    const { question, unread } = currentReview(step, cowork.draft, t);
    const page = useStepFocus(question ? 'question' : step);
    // Whichever way the test was left, what it showed is over: what is tested next is what the review says then.
    useAdjustOnChange([step], ([was]) => { if (was === 'test') test.reset(); });
    const leave = () => { if (!fromHome) keepSentence('new', ''); close(); };
    const header = <PageHeader title={t('assignments.new.title', 'New assignment')} crumbs={[{ label: t('sidebar.cowork', 'Cowork'), onClick: close }]} />;
    return (
        <ItemPage header={header}>
            <div ref={page} className="cowork-wizard mx-auto w-full max-w-[720px]" data-testid="new-assignment">
                <StepIndicator step={step} live={!(review?.fixed ?? steps)} t={t} />
                {step === 'describe' && <Describe text={text} setText={edit} busy={cowork.submitting} error={cowork.error} onCancel={leave} onNext={() => read(text)}
                    limit={limit} stepTypes={list.data?.stepTypes} model={{ tiers: modelTiers, tier: selectedTier, onTier: setSelectedTier }} />}
                {question && <Question key={question.question} question={question.question} options={question.options} busy={cowork.submitting} error={cowork.error} onBack={() => setStep('describe')}
                    onAnswer={(answer) => { const sentence = `${text.trimEnd()}\n${question.question} ${answer}`; edit(sentence, true); read(sentence); }} />}
                {step === 'review' && !question && review && <ReviewStep review={review} unread={unread ? { busy: cowork.submitting, onRetry: () => read(text) } : undefined} catalogue={catalogue}
                    onChoose={(change) => { setConfirmed(null); setChoices((was) => ({ ...was, ...change })); }} onBack={() => setStep('describe')}
                    onNext={payload => { setConfirmed(withTier(payload, selectedTier)); setStep('test'); }} />}
                {step === 'test' && confirmed && <StartStep confirmed={confirmed} test={test} onCreated={openCreated} setStep={setStep} open={open} />}
            </div>
        </ItemPage>
    );
}
