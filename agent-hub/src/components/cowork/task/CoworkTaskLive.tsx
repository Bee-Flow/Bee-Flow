/**
 * What an opened task is doing right now (./CoworkTaskView.tsx), in place of its latest result: Cowork setting up its
 * steps, a try-out (nothing is changed or sent), or a run. Each shows its parts as they go (../CoworkProgress.tsx): a
 * run that follows the steps its own steps (the run's trace), a try-out the steps it tries, the setting up the phases
 * of making the steps.
 */
import type { ReactNode } from 'react';
import CoworkActivity, { setupActivity } from '../CoworkActivity';
import { briefLine } from '../coworkOverviewModel';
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
function RunLive({ coworkId, run, action, t }: { coworkId: string; run: CoworkRun; action?: ReactNode; t: TranslateFn }) {
    const trace = useCoworkRunTrace(coworkId, run.id).data;
    // The recorded plan supplies the order. The editable draft may already have changed.
    const steps = trace?.recorded && trace.runId === run.id ? trace.steps : [];
    if (run.status !== 'running') return <div data-testid="cowork-task-live"><CoworkActivity captionAbove captionAction={action} tone="rest" work={{ flow: steps, action: 'rest' }}
        message={t('cowork_task.run.reason_done', 'Every step finished as planned.')} /></div>;
    const active = steps.findLast((step) => step.status === 'running');
    const at = active && t('cowork_task.live.step', 'I’m at step {number} of {total}: {title}', { number: steps.indexOf(active) + 1, total: steps.length, title: plainStepTitle(active, t) });
    const completed = steps.filter(s => s.status === 'success').length;
    const progress = steps.length > 0 && <progress className="cowork-live-progress" aria-label={t('cowork_task.trace.completed', 'Completed steps')} value={completed} max={steps.length} />;
    return <div data-testid="cowork-task-live"><CoworkActivity captionAbove captionAction={<>{progress}{action}</>} title={t('cowork_task.live.running', 'Running now')}
        work={{ action: 'executing', apps: [active?.app], stepType: active?.type, flow: steps, focus: active ? steps.indexOf(active) : undefined }} tone={active?.kind === 'ai' ? 'thinking' : 'executing'} testId="cowork-task-progress"
        message={at ?? t('cowork_task.live.working', 'Working on it')} /></div>;
}

interface CoworkTaskLiveProps {
    /** What can be done meanwhile (Stop), under the line that says what is on the go. */
    action?: ReactNode;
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
function StepsLive({ kind, making, job, prompt, action, t }: Pick<CoworkTaskLiveProps, 'kind' | 'making' | 'job' | 'prompt' | 'action' | 't'>) {
    const phase = making.phase ?? (job?.phase && job.phase !== 'replaying' ? job.phase : 'thinking');
    const steps = making.running ? making.steps : job?.steps ?? [];
    const activity = setupActivity(phase, t, making.testStep ?? job?.step ?? undefined, steps.flatMap(s => s.app ? [s.app] : []), steps);
    const changing = kind === 'changing';
    const message = changing && phase !== 'trying' ? t('cowork_home.activity.proposal', 'Preparing and testing your change…') : activity.message;
    const asked = prompt && !changing && <p className={`m-0 ${META} max-w-[48ch] text-center`} data-testid="cowork-task-asked">{t('cowork_task.live.asked', 'What you asked: “{sentence}”', { sentence: briefLine(prompt) })}</p>;
    return <CoworkActivity captionAbove captionAction={<>{asked}{action}</>} testId="cowork-task-live" {...activity} message={message} />;
}

/** It has not begun, or it is being stopped: a line, without the parts of the work. */
const waitWords = (kind: LiveKind | null, t: TranslateFn): string | null => {
    if (kind === 'starting') return t('cowork_task.moment.starting', 'It starts in a moment. The result appears here.');
    return kind === 'stopping' ? t('cowork_task.moment.stopping', 'I’m stopping it.') : null;
};

export default function CoworkTaskLive({ action, startingTest, startingMessage, coworkId, kind, prompt, making, job, tryState, liveRun, runOrder, t }: CoworkTaskLiveProps) {
    const wait = waitWords(kind, t);
    if (wait) return <CoworkActivity captionAbove captionAction={action} tone="rest" testId="cowork-task-live" message={wait} />;
    if (kind === 'making' || kind === 'changing') return <StepsLive kind={kind} making={making} job={job} prompt={prompt} action={action} t={t} />;
    if (kind === 'testing' || startingTest) return <CoworkTestProgress state={tryState?.done ? null : tryState} runOrder={runOrder} action={action} t={t} />;
    if (liveRun) return <RunLive coworkId={coworkId} run={liveRun} action={action} t={t} />;
    return <CoworkActivity captionAbove captionAction={action} tone="executing" message={startingMessage ?? t('cowork_task.live.working', 'Working on it')} />;
}
