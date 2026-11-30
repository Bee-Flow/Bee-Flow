/**
 * Step 3 of "New assignment": the test and its result, then "Turn on" (./useAssignmentTest.ts does the work). What the
 * test produced is shown as the member would have received it; with fixed steps nothing was sent, without them the
 * page said before the start that the test runs once for real.
 */
import { CheckCircle2, Loader2 } from 'lucide-react';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import CoworkEffectPreview from '../task/CoworkEffectPreview';
import { recipientWord } from '../task/coworkTaskSendsModel';
import type { TestPhase } from './useAssignmentTest';
import { MUTED, PANEL } from './assignmentUi';

export interface AssignmentTestStepProps {
    state: TestPhase;
    /** It gets fixed steps: the test sends nothing. */
    steps: boolean;
    onStart: () => void;
    onTurnOn: () => void;
    turningOn: boolean;
    turnOnError: string | null;
    /** Back to the review: only before anything was created. */
    onBack: () => void;
    /** Open the assignment that was created (to fix what the test found). */
    onOpen: (id: string) => void;
}

function Progress({ message }: { message: string }) {
    return (
        <p role="status" className="m-0 flex items-center gap-2 text-[var(--ui-text)]" data-testid="assignment-test-progress">
            <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />
            {message}
        </p>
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
            <div className="min-w-0 break-words"><MarkdownRenderer content={text} /></div>
        </div>
    );
}

type Tested = Extract<TestPhase, { phase: 'tested' }>;
type Ran = Extract<TestPhase, { phase: 'ran' }>;

/** "It read: Fireflies (4), Calendar": what the test read, in counts. */
function ReadLine({ reads, t }: { reads: ReadonlyArray<{ title: string; items: number | null }>; t: TranslateFn }) {
    if (reads.length === 0) return null;
    const what = reads.map((r) => (r.items === null ? r.title : `${r.title} (${r.items})`)).join(', ');
    return <p className={MUTED}>{t('assignments.test.read', 'It read: {what}', { what })}</p>;
}

/** What the test of the fixed steps produced: the plan's own test result. */
function TestedResult({ state, t }: { state: Tested; t: TranslateFn }) {
    const tried = state.plan.tried;
    const result = state.plan.triedResult;
    const to = result ? recipientWord(state.plan.draft?.recipients?.[result.stepId], t) : null;
    const problems = tried?.problems ?? [];
    const reads = tried?.summary?.reads ?? [];
    return (
        <>
            <p className={MUTED}>{to
                ? t('assignments.test.would_send', 'From the test, on your real data. It would have gone to {who}. Nothing was sent.', { who: to })
                : t('assignments.test.nothing_sent', 'From the test, on your real data. Nothing was sent.')}</p>
            <ReadLine reads={reads} t={t} />
            {result && <CoworkEffectPreview effects={result.effects ?? []} t={t} />}
            {result?.text ? <ResultText title={result.title} text={result.text} /> : <p className="m-0" data-testid="assignment-test-result">{t('assignments.test.no_output', 'The test went through, but there was nothing to show this time.')}</p>}
            {problems.length > 0 && <Banner tone="warning" message={problems.join(' ')} />}
        </>
    );
}

/** What the one real run without fixed steps answered. */
function RanResult({ state, t }: { state: Ran; t: TranslateFn }) {
    const text = state.run.result || state.run.plain || '';
    return (
        <>
            {state.run.status !== 'success' && <Banner tone="danger" message={state.run.plain || t('assignments.test.failed_run', 'The test did not finish. Open the assignment to see why.')} />}
            {text ? <ResultText text={text} /> : <p className="m-0" data-testid="assignment-test-result">{t('assignments.test.no_output', 'The test went through, but there was nothing to show this time.')}</p>}
        </>
    );
}

function Result({ state, t }: { state: TestPhase; t: TranslateFn }) {
    if (state.phase === 'tested') return <TestedResult state={state} t={t} />;
    if (state.phase === 'ran') return <RanResult state={state} t={t} />;
    return null;
}

function canTurnOn(state: TestPhase): boolean {
    if (state.phase === 'tested') return !!state.plan.draft?.fingerprint && !state.plan.tried?.blocksApproval;
    if (state.phase === 'ran') return state.run.status === 'success';
    return state.phase === 'untestable';
}

export default function AssignmentTestStep({ state, steps, onStart, onTurnOn, turningOn, turnOnError, onBack, onOpen }: AssignmentTestStepProps) {
    const { t } = useTranslation();
    const progress = progressWords(state, t);
    const createdId = 'id' in state ? state.id : null;
    return (
        <section className={`${PANEL} flex flex-col gap-4 p-4 sm:p-6`} aria-labelledby="assignment-test-heading" data-testid="assignment-test">
            <h2 id="assignment-test-heading" className="m-0 text-[length:var(--ui-text-lg)] font-semibold">
                {state.phase === 'tested' || state.phase === 'ran'
                    ? <span className="inline-flex items-center gap-2"><CheckCircle2 aria-hidden="true" className="size-5 text-[var(--ui-success)]" />{t('assignments.test.result_heading', 'Test result')}</span>
                    : t('assignments.test.heading', 'Test it once')}
            </h2>
            {state.phase === 'idle' && (
                <>
                    {steps
                        ? <p className={MUTED}>{t('assignments.test.intro_steps', 'Bee sets up the steps and runs them once on your real data. Nothing is sent or changed.')}</p>
                        : <Banner tone="warning" message={t('assignments.test.intro_ai', 'Without fixed steps there is no dry run: the test does the work once for real, and what Bee sends goes out.')} />}
                    <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" onClick={onBack}>{t('assignments.back', 'Back')}</Button>
                        <Button variant="primary" onClick={onStart} data-testid="assignment-test-start">{t('assignments.test.start', 'Start the test')}</Button>
                    </div>
                </>
            )}
            {progress && <Progress message={progress} />}
            {state.phase === 'untestable' && <p className={MUTED}>{t('assignments.test.on_mail', 'This assignment starts when a new e-mail arrives, so it can only be tried on a real e-mail. Bee prepares a draft and does not send it.')}</p>}
            <Result state={state} t={t} />
            {state.phase === 'failed' && <Banner tone="danger" message={state.message} />}
            {turnOnError && <Banner tone="danger" message={turnOnError} />}
            {(canTurnOn(state) || (createdId && !progress)) && (
                <div className="flex flex-wrap gap-2">
                    {createdId && <Button variant="secondary" onClick={() => onOpen(createdId)}>{t('assignments.test.open', 'Open the assignment')}</Button>}
                    {canTurnOn(state) && <Button variant="primary" busy={turningOn} onClick={onTurnOn} data-testid="assignment-turn-on">{t('assignments.turn_on', 'Turn on')}</Button>}
                </div>
            )}
        </section>
    );
}
