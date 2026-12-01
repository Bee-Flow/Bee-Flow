/**
 * Bee with an assignment, on the Overview of its page (./CoworkTaskView.tsx): her workspace (the orb, what the
 * assignment is doing, its steps; ./CoworkOrbWorkspace.tsx), or the one part of it she was asked to open, under her
 * (./CoworkTaskOrb.tsx). The page hands in the parts it also shows as tabs (`parts`).
 */
import { type ReactNode, useState } from 'react';
import { canTry } from '../coworkPlanModel';
import CoworkOperationReview, { type TaskOperation } from './CoworkOperationReview';
import CoworkOrbComposer from './CoworkOrbComposer';
import CoworkOrbWorkspace from './CoworkOrbWorkspace';
import CoworkStepRail from './CoworkStepRail';
import { ChangesBody, DeleteTask, ProofBody } from './CoworkTaskHistory';
import { CurrentActivity, RunHistory, RunRead } from './CoworkTaskNow';
import CoworkTaskOrb, { isSetting, type OrbView } from './CoworkTaskOrb';
import CoworkTaskResult from './CoworkTaskResult';
import CoworkTaskRuns from './CoworkTaskRuns';
import type { TaskTab } from './CoworkTaskTabs';
import CoworkTaskTested, { triedResultOf } from './CoworkTaskTested';
import { MemoryPart, SpendingPart } from './TaskSetKeeps';
import TaskSetTarget from './TaskSetTarget';
import { inRunOrder, planSteps, runFailed } from './coworkTaskModel';
import type { TaskConversation } from './useTaskConversation';
import type { Facts } from './useTaskFacts';
import type { CoworkItem } from '@/api/cowork.types';
import type { PlanState } from '@/api/coworkPlan.types';
import { useCoworkRunTrace } from '@/api/queries/coworkPlan';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';

function useActiveStep(itemId: string, facts: Facts) {
    const trace = useCoworkRunTrace(itemId, facts.liveRun?.id ?? '').data;
    return facts.tryOut.state?.steps.find(step => step.status === 'running')?.id ?? facts.maker.making.testStep?.id ?? (trace?.recorded ? trace.steps.find(s => s.status === 'running')?.id : undefined);
}

function GuidedResult({ item, facts, onChange, t }: { item: CoworkItem; facts: Facts; onChange: () => void; t: TranslateFn }) {
    const { locale } = useTranslation();
    const [notice, setNotice] = useState('');
    const plan = facts.plan;
    if (!facts.live && !facts.latest && plan && triedResultOf(plan)) {
        const check = facts.cards.find(card => card.kind === 'check');
        return <>{notice && <p role="status">{notice}</p>}<CoworkTaskTested coworkId={item.id} plan={plan} fingerprint={check?.fingerprint ?? null} changed={check?.changed} schedule={item}
            onApproved={setNotice} onChange={onChange} onTest={() => facts.tryOut.start.mutate()} testing={facts.startingTest || !canTry(plan)} t={t} /></>;
    }
    if (facts.latest && runFailed(facts.latest)) return <CoworkTaskRuns
        key={facts.latest.id} coworkId={item.id} runs={[facts.latest]} initialRunId={facts.latest.id} withReceipts
        heading={t('cowork_task.orb.run_details', 'See run details')} t={t} />;
    return <>{notice && <p role="status">{notice}</p>}<CoworkTaskResult item={item} latest={facts.latest} locale={locale} t={t} /></>;
}

/** What the orb needs to say how this screen's own work ended, and to start a test (only where the steps can be tested now). */
function orbWorkDone(facts: Facts) {
    const testable = !!facts.plan && canTry(facts.plan) && !facts.live;
    return {
        done: { making: facts.maker.making, tryState: facts.tryOut.state, tryError: facts.tryOut.error },
        onTest: testable ? () => facts.tryOut.start.mutate() : undefined,
    };
}

function SelectableSteps({plan, chat, t}: {plan: PlanState | undefined; chat: TaskConversation; t: TranslateFn}) {
    if (!plan?.draft) return null;
    return <CoworkStepRail steps={planSteps(plan, t)} selected={chat.selected} toggle={chat.toggle} disabled={chat.dialog.isPending} t={t} />;
}

/** Bee with the assignment: her workspace (the orb, what it is doing, its steps), or the one part she was asked to open. */
export default function CoworkTaskBee({ onGone, item, facts, view, saved, setView, chat, parts, heading, actions, t }: {
    onGone: () => void; item: CoworkItem; facts: Facts; view: OrbView; saved: boolean; setView: (view: OrbView) => void;
    chat: TaskConversation; parts: Record<TaskTab, ReactNode>; heading: ReactNode; actions: ReactNode; t: TranslateFn;
}) {
    const active = useActiveStep(item.id, facts);
    const draft = facts.plan?.draft;
    const live = facts.live ? <CurrentActivity item={item} facts={facts} t={t} /> : undefined;
    const workspace = <CoworkOrbWorkspace item={item} plan={facts.plan} chat={chat} select={setView} saved={saved}
        need={facts.cards[0]} latest={facts.latest} live={live} {...orbWorkDone(facts)}
        active={active} t={t} />;
    const current = view === 'edit' && facts.plan && !draft ? 'what' : view;
    const result = <RunRead facts={facts} t={t}><GuidedResult item={item} facts={facts} onChange={() => setView('edit')} t={t} /></RunRead>;
    const history = <RunHistory itemId={item.id} facts={facts} t={t} />;
    const operation = (name: TaskOperation) => <CoworkOperationReview operation={name} item={item} heldBy={facts.heldBy} t={t} onDone={() => setView('overview')} />;
    const {locale} = useTranslation();
    const views = { ...parts,
        goal: <TaskSetTarget coworkId={item.id} t={t} />,
        memory: <MemoryPart coworkId={item.id} t={t} />,
        budget: <SpendingPart coworkId={item.id} limit={item.monthlyBudget ?? null} locale={locale} t={t} />,
        changes: <ChangesBody coworkId={item.id} plan={facts.plan} t={t} />,
        proof: <ProofBody coworkId={item.id} t={t} />,
        test: parts.steps, compare: parts.steps, run: operation('run'), pause: operation('pause'), resume: operation('resume'), delete: <DeleteTask item={item} onGone={onGone} onCancel={() => setView('overview')} t={t} />, result, history, review: parts.result, overview: workspace, edit: workspace, actions, what: parts.settings, when: parts.settings, uses: parts.settings, sends: parts.settings };
    const detail = current === 'steps' ? <>{!facts.live && <SelectableSteps plan={facts.plan} chat={chat} t={t} />}{views.steps}</> : views[current];
    const showLive = facts.live && ['overview', 'review', 'edit', 'test'].includes(current);
    return <CoworkTaskOrb status={facts.status} coworkId={item.id} view={current} thinking={chat.busy || chat.dialog.isPending} select={setView} live={showLive} saved={saved} composer={<CoworkOrbComposer chat={chat} />}
        heading={heading} work={{ flow: draft ? inRunOrder(draft.view.steps, draft.view.runOrder) : [], apps: item.enabledApps, action: isSetting(current) ? 'edit' : 'rest' }} t={t}>
        {showLive ? workspace : detail}
    </CoworkTaskOrb>;
}
