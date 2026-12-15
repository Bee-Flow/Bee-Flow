/**
 * "Steps", in an opened task (./CoworkTaskView.tsx): what it does, in the order it runs.
 *
 *   - Fixed steps are the plan's, in RUN ORDER (server core/cowork/plan/planOrder.mts), with related reads and transformations
 *     grouped into expandable stages. Steps changed since the last approval are marked Changed. For the AI
 *     or an agent, what its last run did. Each step has its kind word (Reads, Changes, Sends to …, AI writes or
 *     decides) and its app, never a tool name. A step that sends names who receives it.
 *   - How it was tested, in plain words (what stopped a test only under "Technical details"); what it may read,
 *     change and send.
 *   - For fixed steps: "Test, sends nothing" (reads real data, changes and sends nothing) and "Compare with last
 *     month" (no app at all, ./CoworkTaskReplay.tsx).
 */
import { keptVerdict, plainProblem, stoppedAt, testFailed, testStopped } from './tryVerdict';
import { mailSummary } from './traceModel';
import CoworkTestProgress from './CoworkTestProgress';
import CoworkTaskFlow from './CoworkTaskFlow';
import { Check, CircleStop, FlaskConical, History, TriangleAlert } from 'lucide-react';
import { triedLines } from '../coworkWiringModel';
import { isTesting } from '@/api/coworkState';
import { canTry } from '../coworkPlanModel';
import { planMayDo, planSteps, runMayDo, runSteps, type MayDo, type TaskMode } from './coworkTaskModel';
import CoworkEffectPreview from './CoworkEffectPreview';
import CoworkTaskReplay from './CoworkTaskReplay';
import { TechnicalDetails } from './taskRows';
import { BTN_QUIET, Failure, META, ROW_ACTIONS } from './taskUi';
import { useCoworkPlanReplay } from '@/api/coworkReplay';
import type { CoworkRun } from '@/api/cowork.types';
import type { PlanState, PlanTryState } from '@/api/coworkPlan.types';
import type { TranslateFn } from '@/hooks/useTranslation';

function MayList({ may, t }: { may: MayDo; t: TranslateFn }) {
    const nothing = t('cowork_task.may.nothing', 'Nothing');
    const row = (label: string, list: string[]) => (
        <>
            <dt className="text-[var(--text-tertiary)]">{label}</dt>
            <dd className="m-0 min-w-0 break-words">{list.length > 0 ? list.join(', ') : nothing}</dd>
        </>
    );
    return (
        <dl aria-label={t('cowork_task.may.label', 'What this assignment may do')} className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5 m-0 text-[14px] px-4 py-3 rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)]" data-testid="cowork-task-may">
            {row(t('cowork_task.may.read', 'May read'), may.read)}
            {row(t('cowork_task.may.change', 'May change'), may.change)}
            {row(t('cowork_task.may.send', 'May send'), may.send)}
        </dl>
    );
}

function leadOf(mode: TaskMode, agentName: string | null, t: TranslateFn): string {
    if (mode === 'steps') return t('cowork_task.steps.lead_same', 'The same steps on every run, from top to bottom.');
    if (mode === 'agent') return t('cowork_task.steps.lead_agent', "Your agent '{agent}' does this. This is what it did last time.", { agent: agentName ?? t('cowork_task.steps.an_agent', 'an agent') });
    return t('cowork_task.steps.lead_ai', 'Bee works out the steps on every run. This is what it did last time.');
}

interface Tested { line: string; ok: boolean | null; technical: string | null; why?: string }

/** Where a test stopped, in a line that says the same right after it and any time later. */
const stoppedLine = (test: PlanTryState | null, t: TranslateFn): string => {
    const step = test ? stoppedAt(test)?.title : null;
    return step
        ? t('cowork_task.orb.test_failed_at', 'The test stopped at “{step}”. Nothing was changed or sent.', { step })
        : t('cowork_task.steps.test_failed', 'The test stopped at a step. Nothing was changed or sent.');
};

function recentTest(tryState: PlanTryState, plan: PlanState | undefined, t: TranslateFn): Tested {
    if (testStopped(tryState)) return { line: t('cowork_task.talk.stopped_test', 'Stopped the test. Nothing was changed or sent.'), ok: null, technical: null };
    const kept = keptVerdict(plan, tryState);
    return testFailed(plan, tryState)
        ? { line: stoppedLine(tryState, t), ok: false, why: plainProblem(kept), technical: tryState.error ?? kept?.problems[0] ?? tryState.problems?.[0] ?? null }
        : { line: t('cowork_task.steps.test_passed', 'Tested just now on your real data. Nothing was changed or sent.'), ok: true, technical: null };
}

/** How it was tested: the test just made (`here`, while nothing newer happened), else the last one the steps know of. */
function testedOf({ mode, plan, tryOut, here: tryState = null, lastTest = null, t }: Pick<CoworkTaskStepsProps, 'mode' | 'plan' | 'tryOut' | 'here' | 'lastTest' | 't'>): Tested | null {
    if (mode !== 'steps' || tryOut.error) return null;
    if (tryState?.done) return recentTest(tryState, plan, t);
    return lastTestOf(plan?.tried, !!plan?.upToDate, lastTest, t);
}

/**
 * The last test the steps know of. What the server lists as wrong names steps in its own words (an error class, a
 * field in backticks), so it goes under "Technical details"; the line itself is whole without it. `approved`: the
 * steps on screen are the approved ones, so nothing waits for an approval the test could hold back.
 */
function lastTestOf(tried: PlanState['tried'], approved: boolean, test: PlanTryState | null, t: TranslateFn): Tested | null {
    const lines = triedLines(tried, t);
    if (!tried || !lines) return null;
    const technical = lines.problems.length > 0 ? lines.problems.join('\n') : null;
    if (lines.tone === 'ok') return { line: lines.line, ok: true, technical: null };
    if (!tried.current) return { line: t('cowork_task.steps.test_stale', 'The steps changed since their last test. Test them again before you approve them.'), ok: false, technical };
    if (tried.status === 'failed') {
        const line = approved || test
            ? stoppedLine(test, t)
            : t('cowork_task.steps.last_test_failed', 'The last test did not pass, so these steps cannot be approved yet. Nothing was changed or sent.');
        const raw = test ? stoppedAt(test)?.error : null;
        return { line, ok: false, why: plainProblem(tried), technical: [technical, raw].filter(Boolean).join('\n') || null };
    }
    return { line: t('cowork_task.steps.not_tested', 'Not tested yet: the steps cannot run as they are.'), ok: false, technical };
}

function TestedLine({ tested, test, t }: { tested: Tested; test?: PlanTryState | null; t: TranslateFn }) {
    const Mark = tested.ok === null ? CircleStop : tested.ok ? Check : TriangleAlert;
    const reads = test?.done ? test.steps.filter(s => s.status === 'success' && s.mail) : [];
    return (
        <div className="cowork-test-result flex flex-col gap-1" data-testid="cowork-task-tested" data-ok={tested.ok}>
            <p role="status" className="flex items-start gap-2 text-[14px]">
                <Mark aria-hidden="true" size={16} className="mt-0.5 flex-shrink-0" /><span>{tested.line}</span>
            </p>
            {tested.why && <p className="m-0 pl-6 text-[14px] text-[var(--text-primary)]" data-testid="cowork-task-tested-why">{tested.why}</p>}
            {!!reads.length && <ul aria-label={t('cowork_task.trace.mail_checks', 'Mail checks in the test')}>
                {reads.map(s => <li key={s.id}>{mailSummary(s.mail!, t)}</li>)}
            </ul>}
            <TechnicalDetails text={tested.technical} t={t} />
        </div>
    );
}

interface TryOut {
    state: PlanTryState | null;
    starting: boolean;
    error: unknown;
    onStart: () => void;
}

interface CoworkTaskStepsProps {
    coworkId: string;
    mode: TaskMode;
    plan: PlanState | undefined;
    latestRun: CoworkRun | null;
    agentName: string | null;
    tryOut: TryOut;
    /** The test this screen just made, while no run, other steps or approval came after it. */
    here?: PlanTryState | null;
    /** The last test of exactly these steps, where it can still be read. */
    lastTest?: PlanTryState | null;
    problem?: string;
    /** How many runs there are: without one there is nothing to compare with. */
    runs?: number;
    /** Something is on the go: no new test now. */
    live: boolean;
    /** Someone else's task: the steps are shown, nothing is tested. */
    readOnly: boolean;
    requested?: 'test' | 'compare';
    controlsOnly?: boolean;
    onRebuild?: () => void;
    t: TranslateFn;
}

function TestAndCompare({ coworkId, plan, tryOut, live, runs = 1, titleOf, requested, t }: Pick<CoworkTaskStepsProps, 'requested' | 'coworkId' | 'tryOut' | 'live' | 'runs' | 't'> & { plan: PlanState; titleOf: (id: string) => string | null }) {
    const { start, started, state, error } = useCoworkPlanReplay(coworkId);
    const comparing = start.isPending || (!!started && !state?.done && !error);
    // Without a run there is nothing to compare with.
    const comparable = requested ? requested === 'compare' : runs > 0;
    const test = <button type="button" className={BTN_QUIET} disabled={live || tryOut.starting || !canTry(plan)} onClick={tryOut.onStart}><FlaskConical aria-hidden="true" size={16} />{t('cowork_task.steps.test', 'Test, sends nothing')}</button>;
    const compare = <button type="button" className={BTN_QUIET} disabled={comparing} onClick={() => start.mutate()}><History aria-hidden="true" size={16} />{t('cowork_task.steps.compare', 'Compare with last month')}</button>;
    return (
        <div className="flex flex-col gap-2">
            <div className={`cowork-test-actions ${ROW_ACTIONS}`}>
                {requested !== 'compare' && test}
                {comparable && compare}
            </div>
            {!requested && comparable && <p className={META}>{t('cowork_task.steps.both_safe', "Both are safe: a test reads real data but changes and sends nothing. A comparison runs today's steps on last month's runs and touches no app at all.")}</p>}
            <Failure error={tryOut.error || error} t={t} />
            {state && <CoworkTaskReplay state={state} titleOf={titleOf} onClose={() => start.reset()} t={t} />}
        </div>
    );
}

function NotebookRepair({ plan, live, onRebuild, t }: Pick<CoworkTaskStepsProps, 'plan' | 'live' | 'onRebuild' | 't'>) {
    if (!onRebuild || !plan?.draft?.findings.some((f) => f.code === 'step.chat_notebook')) return null;
    return <button type="button" className={BTN_QUIET} disabled={live} onClick={onRebuild}>
        {t('cowork_task.steps.replace_notebook', 'Rebuild and test for delivery in Cowork')}
    </button>;
}

function testInProgress(tryOut: TryOut, plan: PlanState | undefined) {
    return !tryOut.error && (tryOut.starting || (!!tryOut.state && !tryOut.state.done) || isTesting(plan));
}

function TestRunning({ tryOut, plan, t }: Pick<CoworkTaskStepsProps, 'tryOut' | 'plan' | 't'>) {
    return <CoworkTestProgress state={tryOut.state?.done ? null : tryOut.state} runOrder={plan?.draft?.view.runOrder} t={t} />;
}

/** What the test that was just made held back: what it would have changed or sent. */
function HeldBack({ here, t }: Pick<CoworkTaskStepsProps, 'here' | 't'>) {
    return here?.done && !testStopped(here) ? <CoworkEffectPreview effects={here.steps.filter((s) => s.held && s.status !== 'not_reached')} t={t} /> : null;
}

function RequestedOperation(props: CoworkTaskStepsProps) {
    const { requested, plan, readOnly, tryOut, here = null, coworkId, live, t } = props;
    if (!plan?.draft || readOnly) return <p role="status">{t('cowork_task.steps.needs_plan', 'This requires an assignment with fixed steps.')}</p>;
    if (requested === 'test' && testInProgress(tryOut, plan)) return <TestRunning tryOut={tryOut} plan={plan} t={t} />;
    if (requested === 'test' && !canTry(plan)) return <p role="status">{plan.draft.findings[0]?.message ?? t('cowork_task.steps.not_tested', 'Not tested yet: the steps cannot run as they are.')}</p>;
    const tested = requested === 'test' ? testedOf({ ...props, mode: 'steps' }) : null;
    const steps = planSteps(plan, t);
    return <div className="grid gap-3">
        {tested && <TestedLine tested={tested} test={props.lastTest} t={t}/>}
        {requested === 'test' && <HeldBack here={here} t={t} />}
        <TestAndCompare requested={requested} plan={plan} coworkId={coworkId} live={live} tryOut={tryOut} titleOf={id => steps.find(step => id === step.id)?.title ?? null} t={t}/>
    </div>;
}

export default function CoworkTaskSteps(props: CoworkTaskStepsProps) {
    return props.requested ? <RequestedOperation {...props}/> : <TaskStepsOverview {...props}/>;
}

function TaskStepsOverview(props: CoworkTaskStepsProps) {
    const { coworkId, mode, plan, latestRun, agentName, tryOut, here = null, runs, live, readOnly, controlsOnly, onRebuild, t } = props;
    const fixed = mode === 'steps' && !!plan;
    const steps = fixed ? planSteps(plan, t) : runSteps(latestRun, t);
    const may = fixed ? planMayDo(plan, t) : runMayDo(steps);
    if (testInProgress(tryOut, plan)) return <TestRunning tryOut={tryOut} plan={plan} t={t} />;
    const tested = testedOf(props);
    const titleOf = (id: string) => steps.find((s) => s.id === id)?.title ?? null;
    return (
        <div className="flex flex-col gap-3" data-testid="cowork-task-steps">
            {fixed && !readOnly && <TestAndCompare coworkId={coworkId} plan={plan} tryOut={tryOut} live={live} runs={runs} titleOf={titleOf} t={t} />}
            {tested && <TestedLine tested={tested} test={props.lastTest} t={t} />}
            <HeldBack here={here} t={t} />
            {!controlsOnly && <><p className={META}>{leadOf(mode, agentName, t)}</p>
            {steps.length ? <CoworkTaskFlow steps={steps} t={t} problem={props.problem} /> : <p className={META}>{t('cowork_task.steps.none_yet', 'It has not run yet. After its first run you see here what it did.')}</p>}</>}
            <NotebookRepair plan={plan} live={live} onRebuild={onRebuild} t={t} />
            <MayList may={may} t={t} />
        </div>
    );
}
