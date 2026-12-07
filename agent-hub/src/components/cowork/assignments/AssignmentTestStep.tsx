/**
 * Step 3 of "New assignment": the test and its result, then "Turn on" (./useAssignmentTest.ts does the work). What the
 * test produced is shown as the member would have received it; with fixed steps nothing was sent, without them the
 * page said before the start that the test runs once for real. A test that did not work says so, in plain words, with
 * what can be done about it; only one that worked has a tick and "Turn on".
 */
import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { canApprove } from '@/api/coworkState';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { keepLineBreaks } from '../task/coworkTaskModel';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import CoworkEffectPreview from '../task/CoworkEffectPreview';
import CoworkPlannerWords from '../task/CoworkPlannerWords';
import { recipientWord } from '../task/coworkTaskSendsModel';
import type { TestPhase } from './useAssignmentTest';
import { MUTED, PANEL } from './assignmentUi';

export interface AssignmentTestStepProps {
    state: TestPhase;
    /** It gets fixed steps: the test sends nothing. */
    steps: boolean;
    onStart: () => void;
    /** The same assignment once more; null while there is none yet (then the start is tried again). */
    onAgain: (() => void) | null;
    onStop: () => void;
    /** A Stop is on its way to the server. */
    stopping?: boolean;
    /** Why the last Stop did not stop the test; null when it did, or none was pressed. */
    stopError?: string | null;
    onTurnOn: () => void;
    turningOn: boolean;
    turnOnError: string | null;
    /** Back to the review. */
    onBack: () => void;
    /** Back to the description, to say it differently. */
    onReword: () => void;
    /** Open the assignment that was created. */
    onOpen: (id: string) => void;
}

type Tested = Extract<TestPhase, { phase: 'tested' }>;
type Ran = Extract<TestPhase, { phase: 'ran' }>;

/** How the test ended: it worked, it did not, or it waits for something; null while it has not ended. */
type Verdict = 'good' | 'bad' | 'waits' | 'stopped' | null;

const WAITING_RUN = new Set(['needs_review', 'waiting', 'awaiting_approval']);

function ranVerdict({ run }: Ran): Verdict {
    if (run.status === 'success') return 'good';
    if (WAITING_RUN.has(run.status)) return 'waits';
    return run.status === 'stopped' ? 'stopped' : 'bad';
}

function verdictOf(state: TestPhase): Verdict {
    switch (state.phase) {
        case 'tested': return canApprove(state.plan) ? 'good' : 'bad';
        case 'ran': return ranVerdict(state);
        case 'failed': return 'bad';
        case 'stopped': return 'stopped';
        default: return null;
    }
}

interface StopControl { onStop: () => void; stopping?: boolean; stopError?: string | null }

function Progress({ message, hint, stop }: { message: string; hint: string | null; stop: StopControl | null }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-2">
            <p role="status" className="m-0 flex items-center gap-2 text-[var(--ui-text)]" data-testid="assignment-test-progress">
                <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />
                {message}
            </p>
            {hint && <p className={MUTED}>{hint}</p>}
            {stop && <div><Button size="sm" variant="secondary" busy={stop.stopping} onClick={stop.onStop} data-testid="assignment-test-stop">{t('cowork_home_flow.stop', 'Stop')}</Button></div>}
            {stop?.stopError && <Banner tone="danger" message={stop.stopError} />}
        </div>
    );
}

function progressWords(state: TestPhase, t: TranslateFn): string | null {
    if (state.phase === 'creating') return t('assignments.test.creating', 'Bee is getting it ready…');
    if (state.phase === 'setting_up') return t('assignments.test.setting_up', 'Bee is setting up the steps…');
    if (state.phase === 'testing') {
        return state.step
            ? t('assignments.test.testing_step', 'Testing step {step} of {total}: {title}. Nothing is sent.', { step: state.step.number, total: state.step.total, title: state.step.title })
            : t('assignments.test.testing', 'Testing once. Nothing is sent.');
    }
    if (state.phase === 'running') return t('assignments.test.running', 'Bee is doing it once now…');
    return null;
}

function ResultText({ title, text }: { title?: string | null; text: string }) {
    return (
        <div className="flex flex-col gap-1.5 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-app)] px-3 py-2.5" data-testid="assignment-test-result">
            {title && <span className="font-semibold break-words">{title}</span>}
            <div className="min-w-0 break-words"><MarkdownRenderer content={keepLineBreaks(text)} /></div>
        </div>
    );
}

/** The server's own words about what went wrong, for whoever wants them. */
function Technical({ lines, t }: { lines: readonly string[]; t: TranslateFn }) {
    if (lines.length === 0) return null;
    return (
        <details className={MUTED}>
            <summary className="cursor-pointer">{t('cowork_home_flow.test.technical', 'Technical details')}</summary>
            <ul className="m-0 mt-1 pl-5">{lines.map((line) => <li key={line} className="break-words">{line}</li>)}</ul>
        </details>
    );
}

/** "It read: Fireflies (4), Calendar": what the test read, in counts. */
function ReadLine({ reads, t }: { reads: ReadonlyArray<{ title: string; items: number | null }>; t: TranslateFn }) {
    if (reads.length === 0) return null;
    const what = reads.map((r) => (r.items === null ? r.title : `${r.title} (${r.items})`)).join(', ');
    return <p className={MUTED}>{t('assignments.test.read', 'It read: {what}', { what })}</p>;
}

/** Why a test of the steps cannot be approved, in one plain sentence. */
function problemWords({ plan }: Tested, t: TranslateFn): string {
    if (plan.draft?.findings.length) return t('cowork_home_flow.test.blocked', 'The steps cannot run like this. Try again, or say it in other words.');
    if (plan.tried?.status === 'failed') return t('cowork_home_flow.test.failed', 'The test stopped at a step. Nothing was sent or changed.');
    return t('cowork_home_flow.test.unfinished', 'The test did not finish. Nothing was sent or changed.');
}

type PlanOfTest = Tested['plan'];

/** What a test that worked produced, as the member would have received it. */
function GoodTest({ plan, t }: { plan: PlanOfTest; t: TranslateFn }) {
    const result = plan.triedResult;
    const to = result ? recipientWord(plan.draft?.recipients?.[result.stepId], t) : null;
    const problems = plan.tried?.problems ?? [];
    return (
        <>
            <p className={MUTED}>{to
                ? t('assignments.test.would_send', 'From the test, on your real data. It would have gone to {who}. Nothing was sent.', { who: to })
                : t('assignments.test.nothing_sent', 'From the test, on your real data. Nothing was sent.')}</p>
            <TestOutput plan={plan} t={t} />
            {!result?.text && <p className="m-0" data-testid="assignment-test-result">{t('assignments.test.no_output', 'The test went through, but there was nothing to show this time.')}</p>}
            {problems.length > 0 && <Banner tone="warning" message={problems.join(' ')} />}
        </>
    );
}

/** What was read, what would have been sent or changed, and the text that came out. */
function TestOutput({ plan, t }: { plan: PlanOfTest; t: TranslateFn }) {
    const result = plan.triedResult;
    return (
        <>
            <ReadLine reads={plan.tried?.summary?.reads ?? []} t={t} />
            {result && <CoworkEffectPreview effects={result.effects ?? []} t={t} />}
            {result?.text && <ResultText title={result.title} text={result.text} />}
        </>
    );
}

/** The test of the fixed steps: what it produced, or what went wrong in plain words; and what Bee said about the steps. */
function TestedResult({ state, good, t }: { state: Tested; good: boolean; t: TranslateFn }) {
    const { plan } = state;
    const said = <CoworkPlannerWords plan={plan} className={MUTED} t={t} />;
    if (good) return <>{said}<GoodTest plan={plan} t={t} /></>;
    return (
        <>
            <Banner tone="warning" message={problemWords(state, t)} />
            {said}
            <TestOutput plan={plan} t={t} />
            <Technical lines={plan.tried?.problems ?? []} t={t} />
        </>
    );
}

/** What the one real run without fixed steps answered. */
function RanResult({ state, t }: { state: Ran; t: TranslateFn }) {
    const { run } = state;
    const verdict = ranVerdict(state);
    const text = verdict === 'good' ? run.result || run.plain || '' : run.result || '';
    return (
        <>
            {verdict === 'bad' && <Banner tone="danger" message={run.plain || t('assignments.test.failed_run', 'The test did not finish. Open the assignment to see why.')} />}
            {verdict === 'waits' && <p className="m-0">{run.plain || t('cowork_home_flow.test.waits', 'Bee did its part and now waits for your answer. Open the assignment to give it.')}</p>}
            {text && <ResultText text={text} />}
            {verdict === 'good' && !text && <p className="m-0" data-testid="assignment-test-result">{t('assignments.test.no_output', 'The test went through, but there was nothing to show this time.')}</p>}
            {verdict === 'bad' && <Technical lines={run.error ? [run.error] : []} t={t} />}
        </>
    );
}

function Result({ state, verdict, t }: { state: TestPhase; verdict: Verdict; t: TranslateFn }) {
    if (state.phase === 'tested') return <TestedResult state={state} good={verdict === 'good'} t={t} />;
    if (state.phase === 'ran') return <RanResult state={state} t={t} />;
    if (state.phase === 'failed') return <Banner tone="danger" message={state.message} />;
    if (state.phase === 'stopped') return <p className="m-0">{t('cowork_home_flow.test.stopped', 'You stopped the test. The assignment has no steps yet, so it does not run.')}</p>;
    return null;
}

function Heading({ verdict, created, t }: { verdict: Verdict; created: boolean; t: TranslateFn }) {
    if (verdict === null) return <>{t('assignments.test.heading', 'Test it once')}</>;
    const words: Record<NonNullable<Verdict>, string> = {
        good: t('assignments.test.result_heading', 'Test result'),
        bad: created ? t('cowork_home_flow.test.bad_heading', 'The test did not work') : t('cowork_home_flow.test.refused_heading', 'It could not be created'),
        waits: t('cowork_home_flow.test.waits_heading', 'It waits for you'),
        stopped: t('cowork_home_flow.test.stopped_heading', 'Stopped'),
    };
    return (
        <span className="inline-flex items-center gap-2">
            {verdict === 'good' && <CheckCircle2 aria-hidden="true" className="size-5 text-[var(--ui-success)]" />}
            {verdict === 'bad' && <AlertTriangle aria-hidden="true" className="size-5 text-[var(--ui-warning)]" />}
            {words[verdict]}
        </span>
    );
}

const Buttons = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap gap-2">{children}</div>;

/** Before the start: what the test does, and the way back. */
function Intro({ steps, onBack, onStart, t }: Pick<AssignmentTestStepProps, 'steps' | 'onBack' | 'onStart'> & { t: TranslateFn }) {
    return (
        <>
            {steps
                ? <p className={MUTED}>{t('assignments.test.intro_steps', 'Bee sets up the steps and runs them once on your real data. Nothing is sent or changed.')}</p>
                : <Banner tone="warning" message={t('assignments.test.intro_ai', 'Without fixed steps there is no dry run: the test does the work once for real, and what Bee sends goes out.')} />}
            <Buttons>
                <Button variant="secondary" onClick={onBack}>{t('assignments.back', 'Back')}</Button>
                <Button variant="primary" onClick={onStart} data-testid="assignment-test-start">{t('assignments.test.start', 'Start the test')}</Button>
            </Buttons>
        </>
    );
}

/** After the test: the one thing to do next, and the ways out that fit how it ended. */
function Outcome({ state, verdict, t, ...p }: AssignmentTestStepProps & { verdict: Verdict; t: TranslateFn }) {
    const id = 'id' in state ? state.id : null;
    const turnOn = verdict === 'good' || state.phase === 'untestable';
    const retry = verdict === 'bad' || verdict === 'stopped';
    return (
        <Buttons>
            {(state.phase === 'untestable' || (retry && !id)) && <Button variant="secondary" onClick={p.onBack}>{t('assignments.back', 'Back')}</Button>}
            {retry && id && <Button variant="secondary" onClick={p.onReword}>{t('assignments.review.edit_description', 'Change the description')}</Button>}
            {id && <Button variant={verdict === 'waits' ? 'primary' : 'secondary'} onClick={() => p.onOpen(id)}>{t('assignments.test.open', 'Open the assignment')}</Button>}
            {retry && <Button variant="primary" onClick={id && p.onAgain ? p.onAgain : p.onStart} data-testid="assignment-test-again">{t('cowork_task.retry', 'Try again')}</Button>}
            {turnOn && <Button variant="primary" busy={p.turningOn} onClick={p.onTurnOn} data-testid="assignment-turn-on">{t('assignments.turn_on', 'Turn on')}</Button>}
        </Buttons>
    );
}

export default function AssignmentTestStep(props: AssignmentTestStepProps) {
    const { state, steps, onStop, stopping, stopError, turnOnError } = props;
    const { t } = useTranslation();
    const progress = progressWords(state, t);
    const verdict = verdictOf(state);
    const ended = verdict !== null || state.phase === 'untestable';
    const stoppable = !!progress && state.phase !== 'creating';
    return (
        <section className={`${PANEL} flex flex-col gap-4 p-4 sm:p-6`} aria-labelledby="assignment-test-heading" data-testid="assignment-test" data-verdict={verdict ?? undefined}>
            <h2 id="assignment-test-heading" tabIndex={-1} className="m-0 text-[length:var(--ui-text-lg)] font-semibold outline-none"><Heading verdict={verdict} created={!('id' in state && state.id === null)} t={t} /></h2>
            {state.phase === 'idle' && <Intro {...props} t={t} />}
            {progress && <Progress message={progress} stop={stoppable ? { onStop, stopping, stopError } : null}
                hint={steps && stoppable ? t('cowork_home_flow.test.time', 'This usually takes 1 to 2 minutes. You can leave this page: it goes on, and you find it under Assignments.') : null} />}
            {state.phase === 'untestable' && <p className={MUTED}>{t('assignments.test.on_mail', 'This assignment starts when a new e-mail arrives, so it can only be tried on a real e-mail. Bee prepares a draft and does not send it.')}</p>}
            <Result state={state} verdict={verdict} t={t} />
            {turnOnError && <Banner tone="danger" message={turnOnError} />}
            {ended && <Outcome {...props} verdict={verdict} t={t} />}
        </section>
    );
}
