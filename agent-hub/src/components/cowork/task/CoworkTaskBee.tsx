/**
 * Bee with an assignment, on the Overview of its page (./CoworkTaskView.tsx): her workspace (the orb, what the
 * assignment is at, its steps; ./CoworkOrbWorkspace.tsx), or the one part of it she was asked to open, under her
 * (./CoworkTaskOrb.tsx). The page hands in the parts it also shows as tabs (`parts`).
 */
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { ArrowLeft } from 'lucide-react';
import { LINK_INLINE } from '../coworkUi';
import { isOrbShowing } from './orbViews';
import CoworkOrbComposer from './CoworkOrbComposer';
import CoworkOrbWorkspace from './CoworkOrbWorkspace';
import CoworkStepRail from './CoworkStepRail';
import { ChangesBody, ProofBody } from './CoworkTaskHistory';
import { CurrentActivity, RunHistory, RunRead, StatusLine } from './CoworkTaskNow';
import CoworkTaskOrb, { isSetting, type OrbView } from './CoworkTaskOrb';
import CoworkTaskResult from './CoworkTaskResult';
import { FailedRun } from './CoworkTaskRuns';
import type { TaskTab } from './orbViews';
import MomentActions, { type MomentDoes } from './MomentActions';
import { MemoryPart, SpendingPart } from './TaskSetKeeps';
import TaskSetTarget from './TaskSetTarget';
import { inRunOrder, planSteps, runFailed, runStatus } from './coworkTaskModel';
import type { TaskMoment } from './taskMoment';
import { stoppedAt } from './tryVerdict';
import type { TaskConversation } from './useTaskConversation';
import type { Facts } from './useTaskFacts';
import type { CoworkItem } from '@/api/cowork.types';
import type { PlanState } from '@/api/coworkPlan.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';

type TracedStep = { id: string; status: string };
const runningIn = (steps: readonly TracedStep[] | undefined) => steps?.find(step => step.status === 'running')?.id;

function activeStep(facts: Facts) {
    return runningIn(facts.tryOut.state?.steps) ?? facts.maker.making.testStep?.id ?? runningIn(facts.trace?.steps);
}

/** The step that is done now, and the one its last run (or the test just made) stopped at. */
function markedSteps(facts: Facts, t: TranslateFn) {
    if (facts.live) return { active: activeStep(facts) };
    // A retained test still belongs on Steps. Only a fresh test or an unapproved draft takes precedence here.
    if (facts.lastTest && (facts.here.tryState?.done || !facts.plan?.upToDate)) return { stopped: stoppedAt(facts.lastTest)?.id };
    const issue = facts.latest?.outcome?.kind === 'ai_failed' ? t('cowork_task.trace.ai_step', 'The AI reported a problem here') : undefined;
    return { stopped: facts.problem, issue };
}

/** Moments that are about its last run: what can be done about it is offered where that run is read as well. */
const ABOUT_RUN: ReadonlySet<TaskMoment['kind']> = new Set<TaskMoment['kind']>(['fix', 'failed']);

/** What the moment offers besides reading that run, which is on screen. */
function elsewhere(moment: TaskMoment): TaskMoment {
    const here = (action: TaskMoment['primary']) => action?.do === 'open' && action.view === 'result';
    const more = moment.more.filter((action) => !here(action));
    return { ...moment, primary: here(moment.primary) ? more.shift() ?? null : moment.primary, more };
}

/** Its last result, read: as a run with its steps when it failed, else as the text it is. */
type ResultProps = Pick<Props, 'item' | 'facts' | 'moment' | 'does' | 'onRuns' | 'onSteps' | 't'>;

function TaskRunResult({ item, facts, moment, does, onRuns, onSteps, t }: ResultProps) {
    const { locale } = useTranslation();
    if (facts.latest && runFailed(facts.latest)) return <FailedRun key={facts.latest.id} coworkId={item.id} run={facts.latest} t={t} onSteps={facts.plan?.draft ? onSteps : undefined}>
        {ABOUT_RUN.has(moment.kind) && <MomentActions moment={elsewhere(moment)} does={does} t={t} />}
    </FailedRun>;
    return <CoworkTaskResult item={item} latest={facts.latest} locale={locale} owned onRuns={onRuns} t={t} />;
}

/** In the advanced view the same report opens without the orb. */
export function PlainRunReport({ back, ...props }: ResultProps & { back: () => void }) {
    const { item, facts, t } = props;
    const heading = useRef<HTMLHeadingElement>(null);
    useLayoutEffect(() => heading.current?.focus(), []);
    return <>
        <StatusLine item={item} facts={facts} testId="cowork-task-header" t={t} />
        <div className="cowork-detail-heading flex flex-wrap items-center justify-between gap-2">
            <h2 tabIndex={-1} className="font-semibold outline-none" ref={heading}>{t('cowork_task.moment.last_run', 'The last run')}</h2>
            <button type="button" className={LINK_INLINE} onClick={back}><ArrowLeft size={15} aria-hidden="true" />{t('cowork_task.trace.back', 'Back to overview')}</button>
        </div>
        <TaskRunResult {...props} />
    </>;
}

function SelectableSteps({ plan, chat, stopped, t }: { plan: PlanState | undefined; chat: TaskConversation; stopped?: string; t: TranslateFn }) {
    if (!plan?.draft) return null;
    return <CoworkStepRail steps={planSteps(plan, t)} selected={chat.selected} onSelect={chat.pick} disabled={chat.dialog.isPending} stopped={stopped} t={t} />;
}

interface Props {
    item: CoworkItem; facts: Facts; view: OrbView; setView: (view: OrbView) => void;
    chat: TaskConversation; moment: TaskMoment; does: MomentDoes;
    parts: Record<TaskTab, ReactNode>; operation: ReactNode; heading: ReactNode; actions: ReactNode; onRuns: () => void; onSteps: () => void; t: TranslateFn;
}

/** The part of the assignment a view shows under Bee. */
function usePart({ item, facts, moment, does, parts, operation, actions, onRuns, onSteps, t }: Props, current: OrbView, workspace: ReactNode): ReactNode {
    const { locale } = useTranslation();
    const views: Record<OrbView, ReactNode> = {
        ...parts,
        goal: <TaskSetTarget coworkId={item.id} t={t} />,
        memory: <MemoryPart coworkId={item.id} t={t} />,
        budget: <SpendingPart coworkId={item.id} limit={item.monthlyBudget ?? null} locale={locale} t={t} />,
        changes: <ChangesBody coworkId={item.id} plan={facts.plan} t={t} />,
        proof: <ProofBody coworkId={item.id} t={t} />,
        test: parts.steps, compare: parts.steps, run: operation, pause: operation, resume: operation, delete: operation,
        result: <RunRead facts={facts} t={t}><TaskRunResult item={item} facts={facts} moment={moment} does={does} onRuns={onRuns} onSteps={onSteps} t={t} /></RunRead>,
        history: <RunHistory itemId={item.id} facts={facts} onSteps={onSteps} t={t} />,
        review: parts.result, overview: workspace, edit: workspace, actions, what: parts.settings, when: parts.settings, uses: parts.settings, sends: parts.settings,
    };
    return views[current];
}

/** The steps of the assignment under their own heading, to say which ones a message is about; then how they were tested. */
const withSteps = (current: OrbView, live: boolean, steps: ReactNode, part: ReactNode): ReactNode => (current === 'steps' ? <>{!live && steps}{part}</> : part);

/** What was named as "edit" is the steps beside Bee; an assignment without steps has only its sentence to edit. */
function viewOf(view: OrbView, { plan, latest, cards }: Facts): OrbView {
    if (view === 'edit' && plan && !plan.draft) return 'what';
    // A run that waits has no result yet: what it waits for is decided there.
    return view === 'result' && latest && runStatus(latest) === 'needs' && cards.length > 0 ? 'review' : view;
}

/** A run that failed left no result: what is read there is the run itself. */
const titleOf = (view: OrbView, { latest }: Facts, t: TranslateFn): string | undefined =>
    (view === 'result' && latest && runFailed(latest) ? t('cowork_task.moment.last_run', 'The last run') : undefined);

/** Bee with the assignment: her workspace, or the one part she was asked to open. */
export default function CoworkTaskBee(props: Props) {
    const { item, facts, view, setView, chat, moment, does, heading, t } = props;
    const { plan, live } = facts;
    const draft = plan?.draft;
    const marked = markedSteps(facts, t);
    const current = viewOf(view, facts);
    const activity = live ? (actions: ReactNode) => <CurrentActivity item={item} facts={facts} action={actions} t={t} /> : undefined;
    const workspace = <CoworkOrbWorkspace item={item} plan={plan} chat={chat} moment={moment} does={does} live={activity}
        progress={facts.liveKind === 'running' ? facts.trace?.steps : undefined} {...marked} t={t} />;
    const part = usePart(props, current, workspace);
    const steps = <SelectableSteps plan={plan} chat={chat} stopped={marked.stopped} t={t} />;
    // What is on the go wins over every view that shows how it stands; reading an older result meanwhile does not.
    const showLive = live && isOrbShowing(current, !!facts.latest);
    const decidedHere = showLive || current === 'overview' || current === 'review';
    const composer = <CoworkOrbComposer chat={chat} makesSteps={!!draft && !plan?.upToDate} live={live || !plan} onSeeChange={decidedHere ? undefined : () => setView('overview')} />;
    return <CoworkTaskOrb title={titleOf(current, facts, t)} status={facts.status} coworkId={item.id} view={current} thinking={moment.kind === 'asking'} select={setView} live={showLive} composer={composer}
        heading={heading} work={{ flow: draft ? inRunOrder(draft.view.steps, draft.view.runOrder) : [], apps: item.enabledApps, action: isSetting(current) ? 'edit' : 'rest' }} t={t}>
        {showLive ? workspace : withSteps(current, live, steps, part)}
    </CoworkTaskOrb>;
}
