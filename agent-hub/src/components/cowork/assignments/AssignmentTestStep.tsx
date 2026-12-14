/**
 * Step 3 of "New assignment": the test and its result, then "Turn on" (./useAssignmentTest.ts does the work). What the
 * test produced is shown as the member would have received it. A failure says
 * what can be done about it; only one that worked has a tick and "Turn on".
 */
import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { passedSetupTest } from '@/api/coworkState';
import type { CoworkPayload, CoworkTriggerPayload } from '@/api/cowork.types';
import { useStartGuard } from '../useStartGuard';
import StartSummary from './StartSummary';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { keepLineBreaks } from '../task/coworkTaskModel';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import CoworkEffectPreview from '../task/CoworkEffectPreview';
import CoworkPlannerWords from '../task/CoworkPlannerWords';
import DeliveryNotice from '../task/DeliveryNotice';
import { recipientWord } from '../task/coworkTaskSendsModel';
import type { TestPhase } from './useAssignmentTest';
import { MUTED, PANEL } from './assignmentUi';

export interface AssignmentTestStepProps {
    payload?: CoworkPayload | CoworkTriggerPayload;
    state: TestPhase;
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
type Verdict = 'good' | 'bad' | 'stopped' | null;

function verdictOf(state: TestPhase): Verdict {
    switch (state.phase) {
        case 'tested': return passedSetupTest(state.plan) ? 'good' : 'bad';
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
            <DeliveryNotice plan={plan} t={t} />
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

function Result({ state, verdict, t }: { state: TestPhase; verdict: Verdict; t: TranslateFn }) {
    if (state.phase === 'tested') return <TestedResult state={state} good={verdict === 'good'} t={t} />;
    if (state.phase === 'failed') return <Banner tone="danger" message={state.message} />;
    if (state.phase === 'stopped') return <p className="m-0">{t('cowork_home_flow.test.stopped', 'You stopped the test. The assignment has no steps yet, so it does not run.')}</p>;
    return null;
}

function Heading({ verdict, created, t }: { verdict: Verdict; created: boolean; t: TranslateFn }) {
    if (verdict === null) return <>{t('assignments.test.heading', 'Test it once')}</>;
    const words: Record<NonNullable<Verdict>, string> = {
        good: t('assignments.test.result_heading', 'Test result'),
        bad: created ? t('cowork_home_flow.test.bad_heading', 'The test did not work') : t('cowork_home_flow.test.refused_heading', 'It could not be created'),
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

const Buttons = ({ children }: { children: ReactNode }) => <div className="cowork-wizard-actions">{children}</div>;

/** Before the start: what the test does, and the way back. */
function Intro({ onBack, onStart, onAgain, blocked, t }: Pick<AssignmentTestStepProps, 'onBack' | 'onStart' | 'onAgain'> & { blocked: boolean; t: TranslateFn }) {
    return (
        <>
            <p className={MUTED}>{t('assignments.test.intro_steps', 'Bee sets up the steps and runs them once on your real data. Nothing is sent or changed.')}</p>
            {onAgain && <p className={MUTED}>{t('cowork_routines.test.replacing', 'Starting this test replaces the previous unapproved test.')}</p>}
            <Buttons>
                <Button variant="secondary" onClick={onBack}>{t('assignments.back', 'Back')}</Button>
                <Button variant="primary" disabled={blocked} onClick={onStart} data-testid="assignment-test-start">{t('assignments.test.start', 'Start the test')}</Button>
            </Buttons>
        </>
    );
}

/** After the test: the one thing to do next, and the ways out that fit how it ended. */
function Outcome({ state, verdict, t, blocked, ...p }: AssignmentTestStepProps & { verdict: Verdict; blocked: boolean; t: TranslateFn }) {
    const id = 'id' in state ? state.id : null;
    const turnOn = verdict === 'good';
    const retry = (verdict === 'bad' || verdict === 'stopped') && !(state.phase === 'failed' && state.retained);
    return (
        <Buttons>
            {retry && !id && <Button variant="secondary" onClick={p.onBack}>{t('assignments.back', 'Back')}</Button>}
            {retry && id && <Button variant="secondary" onClick={p.onReword}>{t('assignments.review.edit_description', 'Change the description')}</Button>}
            {id && <Button variant="secondary" onClick={() => p.onOpen(id)}>{t('assignments.test.open', 'Open the assignment')}</Button>}
            {retry && <Button variant="primary" disabled={blocked} onClick={id && p.onAgain ? p.onAgain : p.onStart} data-testid="assignment-test-again">{t('cowork_task.retry', 'Try again')}</Button>}
            {turnOn && <Button variant="primary" busy={p.turningOn} onClick={p.onTurnOn} data-testid="assignment-turn-on">{t('assignments.turn_on', 'Turn on')}</Button>}
        </Buttons>
    );
}

/** Once a held item exists, it has its own recovery path after approval. */
function useBeforeTest({ state, payload, onStart }: AssignmentTestStepProps) {
    const preview = state.phase === 'idle' || (state.phase === 'failed' && !state.id) ? payload : null;
    const guard = useStartGuard(preview ?? null);
    const start = () => { if (guard.check()) onStart(); };
    return { preview, start, warning: guard.warning };
}

export default function AssignmentTestStep(props: AssignmentTestStepProps) {
    const { state, onStop, stopping, stopError, turnOnError } = props;
    const { t } = useTranslation();
    const progress = progressWords(state, t);
    const verdict = verdictOf(state);
    const ended = verdict !== null;
    const stoppable = !!progress && state.phase !== 'creating';
    const { preview, start, warning } = useBeforeTest(props);
    return (
        <section className={`${PANEL} flex flex-col gap-4 p-4 sm:p-6`} aria-labelledby="assignment-test-heading" data-testid="assignment-test" data-verdict={verdict ?? undefined}>
            <h2 id="assignment-test-heading" tabIndex={-1} className="m-0 text-[length:var(--ui-text-lg)] font-semibold outline-none"><Heading verdict={verdict} created={!('id' in state && state.id === null)} t={t} /></h2>
            {preview && <StartSummary payload={preview} expired={!!warning} />}
            {warning && <Banner tone="danger" message={warning} />}
            {state.phase === 'idle' && <Intro {...props} onStart={start} blocked={!!warning} t={t} />}
            {progress && <Progress message={progress} stop={stoppable ? { onStop, stopping, stopError } : null}
                hint={stoppable ? t('cowork_home_flow.test.time', 'This usually takes 1 to 2 minutes. You can leave this page: it goes on, and you find it under Assignments.') : null} />}
            <Result state={state} verdict={verdict} t={t} />
            {turnOnError && <Banner tone="danger" message={turnOnError} />}
            {ended && <Outcome {...props} verdict={verdict} onStart={start} blocked={!!warning} t={t} />}
        </section>
    );
}
