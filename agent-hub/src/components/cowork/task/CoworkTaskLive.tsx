/**
 * What an opened task is doing right now (./CoworkTaskView.tsx), in place of its latest result: Cowork setting up its
 * steps, a try-out (nothing is changed or sent), or a run. Each shows its parts as they go (../CoworkProgress.tsx): a
 * run that follows the steps its own steps (the run's trace), a try-out the steps it tries, the setting up the phases
 * of making the steps.
 */
import CoworkActivity, { setupActivity } from '../CoworkActivity';
import { briefLine } from '../coworkOverviewModel';
import { inRunOrder } from './coworkTaskModel';
import { META } from './taskUi';
import CoworkTestProgress from './CoworkTestProgress';
import { plainStepTitle } from '../coworkOverviewModel';
import { useCoworkRunTrace } from '@/api/queries/coworkPlan';
import type { PlanMaking } from '@/hooks/useCoworkPlanMaker';
import type { CoworkRun } from '@/api/cowork.types';
import type { PlanJob, PlanTryState } from '@/api/coworkPlan.types';
import type { LiveKind } from './taskMoment';
import type { TranslateFn } from '@/hooks/useTranslation';

/** A run that follows the steps shows them from its trace; any other run is one line. */
function RunLive({ coworkId, run, runOrder, t }: { coworkId: string; run: CoworkRun; runOrder?: string[]; t: TranslateFn }) {
    const trace = useCoworkRunTrace(coworkId, run.id).data;
    const steps = trace?.recorded ? inRunOrder(trace.steps, runOrder) : [];
    if (run.status !== 'running') return <div data-testid="cowork-task-live"><CoworkActivity tone="rest" work={{ flow: steps, action: 'rest' }}
        message={t('cowork_task.run.reason_done', 'Every step finished as planned.')} /></div>;
    const active = steps.findLast((step) => step.status === 'running');
    return <div data-testid="cowork-task-live"><CoworkActivity title={t('cowork_task.live.running', 'Running now')}
        work={{ action: 'executing', apps: [active?.app], stepType: active?.type, flow: steps, focus: active ? steps.indexOf(active) : undefined }} tone={active?.kind === 'ai' ? 'thinking' : 'executing'} testId="cowork-task-progress"
        message={active ? plainStepTitle(active, t) : t('cowork_task.live.working', 'Working on it')} /></div>;
}

interface CoworkTaskLiveProps {
    startingTest?: boolean;
    startingMessage?: string;
    coworkId: string;
    /** What is on the go. */
    kind: LiveKind | null;
    /** What was asked, in its owner's words: in sight while the steps are made from it. */
    prompt?: string;
    making: PlanMaking;
    /** The server's job: a change of the steps that is worked out, or a making this screen did not start. */
    job: PlanJob | null;
    tryState: PlanTryState | null;
    liveRun: CoworkRun | null;
    /** The plan's own run order, for the steps of a try-out. */
    runOrder?: string[];
    t: TranslateFn;
}

/** The steps being made or changed: the phase, and what it is made from. */
function StepsLive({ kind, making, job, prompt, t }: Pick<CoworkTaskLiveProps, 'kind' | 'making' | 'job' | 'prompt' | 't'>) {
    const phase = making.phase ?? (job?.phase && job.phase !== 'replaying' ? job.phase : 'thinking');
    const steps = making.running ? making.steps : job?.steps ?? [];
    const activity = setupActivity(phase, t, making.testStep ?? job?.step ?? undefined, steps.flatMap(s => s.app ? [s.app] : []), steps);
    const changing = kind === 'changing';
    const message = changing && phase !== 'trying' ? t('cowork_home.activity.proposal', 'Preparing and testing your change…') : activity.message;
    return <CoworkActivity testId="cowork-task-live" {...activity} message={message}>
        {prompt && !changing && <p className={`${META} max-w-[42ch] text-center`} data-testid="cowork-task-asked">{t('cowork_task.live.asked', 'What you asked: “{sentence}”', { sentence: briefLine(prompt) })}</p>}
    </CoworkActivity>;
}

export default function CoworkTaskLive({ startingTest, startingMessage, coworkId, kind, prompt, making, job, tryState, liveRun, runOrder, t }: CoworkTaskLiveProps) {
    if (kind === 'making' || kind === 'changing') return <StepsLive kind={kind} making={making} job={job} prompt={prompt} t={t} />;
    if (kind === 'testing' || startingTest) return <CoworkTestProgress state={tryState?.done ? null : tryState} runOrder={runOrder} t={t} />;
    if (liveRun) return <RunLive coworkId={coworkId} run={liveRun} runOrder={runOrder} t={t} />;
    return <CoworkActivity tone="executing" message={startingMessage ?? t('cowork_task.live.working', 'Working on it')} />;
}
