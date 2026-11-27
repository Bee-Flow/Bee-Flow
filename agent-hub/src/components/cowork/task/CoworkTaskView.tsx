/** An owned Cowork assignment as an item page: its header, the tabs Overview, Runs, (Steps,) Settings, and Ask Bee beside it. */
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { teamworkRequest } from '../coworkTeamworkRequest';
import type { CoworkGlobalDestination } from '@/api/coworkProposals';
import { administersOrg } from '../coworkViewer';
import { TaskBack } from '../CoworkPageFrame';
import CoworkPendingPage from '../CoworkPendingPage';
import { useTakePendingQuestion } from '../usePendingBeeDraft';
import CoworkNeedCard from '../CoworkNeedCard';
import { BLOCKS, type NeedCardData } from '../coworkNeedsModel';
import { taskStatus } from '../coworkTaskStatus';
import CoworkStatusPill from '../CoworkStatusPill';
import { whenLine } from '../coworkOverviewModel';
import useCoworkNeedCards from '../useCoworkNeedCards';
import type { CoworkSheetPanelProps } from '../coworkSheetPanels';
import CoworkOrbComposer from './CoworkOrbComposer';
import useTaskConversation, { type TaskConversation } from './useTaskConversation';
import { isSetting, type OrbView } from './CoworkTaskOrb';
import CoworkTaskChange from './CoworkTaskChange';
import { CoworkTaskActions, type HeldBy } from './CoworkTaskHeader';
import CoworkTaskHistory, { DeleteTask } from './CoworkTaskHistory';
import CoworkTaskLive, { isLive } from './CoworkTaskLive';
import CoworkTaskOffer from './CoworkTaskOffer';
import CoworkTaskPeople, { type PeopleRowId } from './CoworkTaskPeople';
import CoworkTaskRuns from './CoworkTaskRuns';
import CoworkTaskResult, { AutoFixNote } from './CoworkTaskResult';
import CoworkTaskSettings from './CoworkTaskSettings';
import CoworkTaskShared from './CoworkTaskShared';
import CoworkTaskSteps from './CoworkTaskSteps';
import CoworkTaskTested, { triedResultOf } from './CoworkTaskTested';
import { canTry } from '../coworkPlanModel';
import { latestRunOf, liveRunOf, runStatus, taskModeOf } from './coworkTaskModel';
import { Failure, META } from './taskUi';
import { LINK_INLINE } from '../coworkUi';
import { useEntitlements } from '../../licensing/EntitlementsContext';
import { useCoworkItem, useCoworkItemActions } from '@/api/coworkTask';
import { useCoworkShares } from '@/api/coworkShares';
import { useCoworkPlanQuery, useCoworkPlanTry } from '@/api/queries/coworkPlan';
import { useCoworkAgents, useCoworkRunsQuery } from '@/api/queries/coworkReads';
import useCoworkPlanMaker from '@/hooks/useCoworkPlanMaker';
import { useTranslation } from '@/hooks/useTranslation';
import type { CoworkItem } from '@/api/cowork.types';
import type { SettingRowId } from './coworkTaskSettingsModel';
import type { TranslateFn } from '@/hooks/useTranslation';
import { HomeChip, type ItemHome } from '@/ui/HomeChip';
import { ItemPage } from '@/ui/PageTemplates';
import { PageHeader } from '@/ui/PageHeader';
import { Tabs, tabId as uiTabId, tabPanelId } from '@/ui/Tabs';

type OwnProps = CoworkSheetPanelProps & { item: CoworkItem };

/** Whether the organisation has automations: then a task may get fixed steps. */
function useMayPlan(): boolean {
    const ent = useEntitlements() as { loading: boolean; can?: (id: string) => boolean };
    return !ent.loading && typeof ent.can === 'function' && ent.can('automations');
}

/** The cards that hold the task back: a hand-off or an invitation asks about another task's work, and does not. */
const holding = (cards: readonly NeedCardData[]): NeedCardData[] => cards.filter((c) => c.kind !== 'hand_off' && c.kind !== 'invitation' && !!BLOCKS[c.kind]);

/** What holds it back from running for real now: something on the go, its steps' approval or first test, or a problem. */
function heldByOf(live: boolean, cards: readonly NeedCardData[]): HeldBy {
    if (live) return 'live';
    const held = holding(cards);
    if (held.length === 0) return null;
    if (held.some((c) => BLOCKS[c.kind] === 'failed')) return 'problem';
    if (held.some((c) => c.kind === 'check')) return 'approval';
    return held.some((c) => c.kind === 'first_test') ? 'test' : 'problem';
}

/** Everything the opened task reads, and what follows from it. */
function useTaskFacts(item: CoworkItem) {
    const plan = useCoworkPlanQuery(item.id).data;
    // Read the runs again when a run starts or ends (the task itself is read again while it runs).
    const runHistory = useCoworkRunsQuery(item.id, item.runCount * 2 + (item.lastStatus === 'running' ? 1 : 0));
    const runs = runHistory.data?.runs;
    const maker = useCoworkPlanMaker(item.id);
    const tryOut = useCoworkPlanTry(item.id);
    const items = useMemo(() => [item], [item]);
    const fingerprint = plan?.draft?.fingerprint;
    const all = useCoworkNeedCards(items);
    const cards = useMemo(() => all.filter((c) => c.itemId === item.id).map((c) => (c.kind === 'check' && fingerprint ? { ...c, fingerprint } : c)), [all, item.id, fingerprint]);
    const liveRun = liveRunOf(runs);
    const startingTest = tryOut.start.isPending || (!!tryOut.started && !tryOut.state && !tryOut.error);
    const testing = maker.making.running || startingTest || (!!tryOut.state && !tryOut.state.done);
    const live = startingTest || isLive({ making: maker.making, tryState: tryOut.state, liveRun }) || item.lastStatus === 'running';
    return {
        plan, runHistory, runs: runs ?? [], maker, tryOut, startingTest, cards, liveRun, latest: latestRunOf(runs), live,
        mode: taskModeOf(item, plan),
        blocked: holding(cards).length > 0,
        heldBy: heldByOf(live, cards),
        status: taskStatus(item, cards, { testing }),
    };
}

type Facts = ReturnType<typeof useTaskFacts>;

function RunRead({ facts, t, children }: { facts: Facts; t: TranslateFn; children: ReactNode }) {
    const query = facts.runHistory;
    if (query.data) return <>{children}</>;
    return query.isError ? <div className="flex flex-wrap items-center gap-2">
        <p role="alert">{t('cowork_task.runs.load_failed', 'I couldn’t load the runs for this assignment.')}</p>
        <button type="button" className={LINK_INLINE} disabled={query.isFetching} onClick={() => { void query.refetch(); }}>{t('cowork_task.retry', 'Try again')}</button>
    </div> : <p role="status" className={META}>{t('cowork_pages.loading', 'Loading…')}</p>;
}

function RunHistory({itemId, facts, onSteps, t}: {itemId: string; facts: Facts; onSteps?: () => void; t: TranslateFn}) {
    return <RunRead facts={facts} t={t}>
        <CoworkTaskRuns coworkId={itemId} runs={facts.runs} total={facts.runHistory.data?.total} onSteps={onSteps} withReceipts heading={t('cowork_task.history.runs', 'Runs')} t={t} />
    </RunRead>;
}

function TopOfTask({ item, facts, onRun, onShare, onGone, t }: { item: CoworkItem; facts: Facts; onRun: () => void; onShare: () => void; onGone: () => void; t: TranslateFn }) {
    const actions = useCoworkItemActions(item.id);
    const [deleting, setDeleting] = useState(false);
    return (
        <>
            {!facts.live && <CoworkTaskActions item={item} heldBy={facts.heldBy} busy={actions.runNow.isPending || actions.toggle.isPending} t={t}
                onRunNow={() => { actions.runNow.mutate(); onRun(); }} onToggle={() => actions.toggle.mutate()} onShare={onShare} onDelete={() => setDeleting(true)} />}
            {deleting && <DeleteTask item={item} onGone={onGone} onCancel={() => setDeleting(false)} t={t} />}
            <Failure error={actions.runNow.error || actions.toggle.error} t={t} />
        </>
    );
}

function CurrentActivity({ item, facts, t }: { item: CoworkItem; facts: Facts; t: TranslateFn }) {
    const [observedRunId, setObservedRunId] = useState<string | null>(null);
    if (facts.liveRun && observedRunId !== facts.liveRun.id) setObservedRunId(facts.liveRun.id);
    const latest = facts.latest;
    const completed = latest && latest.id === observedRunId && runStatus(latest) === 'done' ? latest : null;
    if (!facts.live && (!completed || facts.blocked)) return null;
    return <CoworkTaskLive startingTest={facts.startingTest} coworkId={item.id} making={facts.maker.making} tryState={facts.tryOut.state} liveRun={facts.liveRun ?? completed} runOrder={facts.plan?.draft?.view.runOrder} t={t} />;
}

/** What waits for the owner, what is on the go, or the latest result; and what it could do cheaper. */
function NowOfTask({ item, facts, mayPlan, open, onChange, locale, t }: { item: CoworkItem; facts: Facts; mayPlan: boolean; open: CoworkSheetPanelProps['open']; onChange: () => void; locale: string; t: TranslateFn }) {
    const [done, setDone] = useState<string | null>(null);
    const onOpenTask = (itemId: string, focus?: 'steps' | 'review') => open({ kind: 'task', id: itemId, ...(focus ? { focus } : {}) });
    const quiet = !facts.blocked && !facts.live;
    // Steps that wait for approval and whose test left something to show: the owner decides on what they see.
    const check = triedResultOf(facts.plan) ? facts.cards.find((c) => c.kind === 'check' && !!c.fingerprint) : undefined;
    return (
        <>
            {done && <p role="status" className={META} data-testid="cowork-task-done">{done}</p>}
            {facts.cards.filter((need) => need !== check).map((need) => <CoworkNeedCard key={need.key} need={need} solo onOpenTask={onOpenTask} onDone={setDone} />)}
            {facts.plan && !facts.live && (
                <CoworkTaskTested coworkId={item.id} plan={facts.plan} fingerprint={check?.fingerprint ?? null} changed={!!check?.changed} onApproved={setDone} onChange={onChange}
                    onTest={() => facts.tryOut.start.mutate()} testing={facts.tryOut.start.isPending || !canTry(facts.plan)} t={t} />
            )}
            <CurrentActivity item={item} facts={facts} t={t} />
            {quiet && (
                <>
                    <AutoFixNote coworkId={item.id} t={t} />
                    <RunRead facts={facts} t={t}><CoworkTaskResult item={item} latest={facts.latest} locale={locale} t={t} /></RunRead>
                    <CoworkTaskOffer coworkId={item.id} hasSteps={facts.mode === 'steps'} mayPlan={mayPlan} making={facts.maker.making.running} onMakeFromRuns={() => { void facts.maker.start(true); }} t={t} />
                </>
            )}
        </>
    );
}

type AssignmentTab = 'overview' | 'runs' | 'steps' | 'settings';

/** Where a page the conversation names opens, as a tab of the assignment page. */
const TAB_OF: Readonly<Partial<Record<string, AssignmentTab>>> = {
    history: 'runs', result: 'overview', review: 'overview', overview: 'overview', steps: 'steps', test: 'steps', compare: 'steps',
    people: 'settings', edit: 'settings', goal: 'settings', memory: 'settings', budget: 'settings', changes: 'runs', proof: 'runs',
};
/** The conversation's word for each tab. */
const VIEW_OF: Readonly<Record<AssignmentTab, OrbView>> = { overview: 'result', runs: 'history', steps: 'steps', settings: 'what' };

const homeTransfers = {new_task: 'create', attention: 'attention', shared_tasks: 'shared'} as const;
function goHome(next: string): next is keyof typeof homeTransfers {
    return next in homeTransfers;
}

function peopleDestination(next: string): next is PeopleRowId {
    return ['share', 'give', 'pass', 'template'].includes(next);
}

/** Ask Bee about this assignment: the conversation, next to the page (in the right panel, under the content on a phone). */
function AskBee({ chat, t }: { chat: TaskConversation; t: TranslateFn }) {
    return (
        <section className="flex h-full min-h-0 flex-col gap-2 p-4" aria-label={t('assignments.ask_bee', 'Ask Bee')}>
            <h2 className="m-0 text-[length:var(--ui-text-md)] font-semibold text-[var(--ui-text)]">{t('assignments.ask_bee', 'Ask Bee')}</h2>
            <p className="m-0 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]">{t('assignments.ask_bee_hint', 'Ask a question about this assignment, or tell Bee what to change.')}</p>
            <CoworkOrbComposer chat={chat} />
        </section>
    );
}

function tabsOf(t: TranslateFn): Array<{ id: AssignmentTab; label: string }> {
    return [
        { id: 'overview', label: t('assignments.tabs.overview', 'Overview') },
        { id: 'runs', label: t('assignments.tabs.runs', 'Runs') },
        { id: 'steps', label: t('cowork_task.steps.heading', 'Steps') },
        { id: 'settings', label: t('cowork_task.set.heading', 'Settings') },
    ];
}

/** The assignment's header: Cowork / its name, and who can open it (the people it is shared with). */
function AssignmentHeader({ item, onBack, onShare, t }: { item: CoworkItem; onBack: () => void; onShare: () => void; t: TranslateFn }) {
    const shares = useCoworkShares(item.id, true).query.data ?? [];
    const home: ItemHome = shares.length > 0 ? { kind: 'people', count: shares.length } : { kind: 'private' };
    return <PageHeader title={item.title || t('cowork_task.head.untitled', 'Untitled task')} crumbs={[{ label: t('sidebar.cowork', 'Cowork'), onClick: onBack }]}
        home={<HomeChip home={home} onClick={onShare} />} />;
}

function useConversationRoutes({ item, open, user, fillComposer, openTab, setSetting, setPeople, setAccessTurn, t }: Pick<OwnProps, 'item' | 'open' | 'user' | 'fillComposer'> & {
    openTab: (tab: AssignmentTab) => void; setSetting: (row: SettingRowId | null) => void; setPeople: (row: PeopleRowId | null) => void;
    setAccessTurn: (change: (turn: { message: string; n: number }) => { message: string; n: number }) => void; t: TranslateFn;
}) {
    return (next: OrbView | PeopleRowId | CoworkGlobalDestination, message = '', section?: string, reply?: (text: string) => void) => {
        if (goHome(next)) return fillComposer(message, homeTransfers[next]);
        if (next === 'teamwork') return open(teamworkRequest(message, item.id, true) ?? {kind: 'teamwork'});
        if (next === 'org') {
            if (administersOrg(user)) open({kind: 'org', section});
            else reply?.(t('cowork_panels.org.not_admin', 'Only administrators of your organisation can see and change these rules.'));
            return;
        }
        if (next === 'preferences' || next === 'templates') return open({kind: next === 'preferences' ? 'settings' : next, section});
        if (peopleDestination(next)) {
            setAccessTurn(turn => ({message, n: turn.n + 1}));
            setPeople(next);
            return openTab('settings');
        }
        if (next === 'people') { setPeople(null); return openTab('settings'); }
        if (isSetting(next)) { setSetting(next); return openTab('settings'); }
        openTab(TAB_OF[next] ?? 'overview');
    };
}

function TaskMain({ item, facts, panel, open, close, user, fillComposer }: OwnProps & { facts: Facts }) {
    const { t, locale } = useTranslation();
    const mayPlan = useMayPlan();
    const agents = useCoworkAgents(facts.mode === 'agent');
    const { tabId, tab, setTab, openTab, setting, setSetting } = useTaskNavigation(panel);
    const [people, setPeople] = useState<PeopleRowId | null>(null);
    const [accessTurn, setAccessTurn] = useState({message: '', n: 0});
    const rebuild = () => { void facts.maker.start(false, facts.plan?.automationId ?? undefined); openTab('overview'); };
    const route = useConversationRoutes({ item, open, user, fillComposer, openTab, setSetting, setPeople, setAccessTurn, t });
    const chat = useTaskConversation({ item, plan: facts.plan, view: VIEW_OF[tab], live: facts.live,
        select: (next, message, section) => route(next, message, section, (text) => chat.setReply(text)), openTask: (id, shared) => open({kind: shared ? 'shared' : 'task', id}), rebuild, t });
    const send = chat.send;
    const takePending = useTakePendingQuestion();
    const dialogPending = chat.dialog.isPending;
    useEffect(() => {
        if (dialogPending || panel.kind !== 'task') return;
        const question = panel.takeQuestion?.() || takePending();
        if (question) send(question, {keepDraft: true});
    }, [panel, send, takePending, dialogPending]);
    const share = () => { setPeople('share'); openTab('settings'); };
    const panels: Record<AssignmentTab, ReactNode> = {
        overview: <>
            <p className="m-0 flex flex-wrap items-center gap-2"><CoworkStatusPill status={facts.status} animate={false} /><span className={META} data-testid="cowork-task-when">{whenLine(item, t)}</span></p>
            <TopOfTask item={item} facts={facts} onRun={() => openTab('overview')} onShare={share} onGone={close} t={t} />
            <NowOfTask item={item} facts={facts} mayPlan={mayPlan} open={open} locale={locale} t={t} onChange={() => { setSetting('what'); openTab('settings'); }} />
        </>,
        runs: <CoworkTaskHistory item={item} plan={facts.plan} onGone={close} t={t}>
            <RunHistory itemId={item.id} facts={facts} onSteps={() => openTab('steps')} t={t} />
        </CoworkTaskHistory>,
        steps: <>
            <CoworkTaskChange coworkId={item.id} draft={facts.plan?.draft} approved={!!facts.plan?.upToDate} live={facts.live} onSetting={row => { setSetting(row); openTab('settings'); }} t={t} />
            <div className={facts.live ? undefined : 'peer-open/change:hidden'}>
                <CoworkTaskSteps coworkId={item.id} mode={facts.mode} plan={facts.plan} latestRun={facts.latest} t={t} live={facts.live} readOnly={false} controlsOnly={false} onRebuild={rebuild}
                    agentName={agents.find((a) => a.id === item.agentId)?.name ?? null}
                    tryOut={{ state: facts.tryOut.state, starting: facts.startingTest, error: facts.tryOut.error, onStart: () => facts.tryOut.start.mutate() }} />
            </div>
        </>,
        settings: <>
            <CoworkTaskSettings item={item} mode={facts.mode} plan={facts.plan} mayPlan={mayPlan} focused={false} open={setting} onOpen={setSetting} onSaved={() => undefined} onRecipients={chat.askRecipient}
                onRebuild={rebuild} onOpenTask={(id) => open({ kind: 'task', id })} live={facts.live} locale={locale} t={t} />
            <CoworkTaskPeople onAccessSaved={() => chat.setReply(t('cowork_task.share.saved', 'Access updated.'))} onTeamwork={(mode, message) => open({kind: 'teamwork', request: {mode, message, itemId: item.id}})}
                focused={false} key={accessTurn.n} request={accessTurn.message} coworkId={item.id} title={item.title} open={people} onOpen={setPeople} onGone={close} t={t} />
        </>,
    };
    const tabs = tabsOf(t);
    const current = tabs.some((x) => x.id === tab) ? tab : 'overview';
    return (
        <ItemPage header={<AssignmentHeader item={item} onBack={close} onShare={share} t={t} />}
            tabs={<Tabs items={tabs} value={current} onChange={setTab} label={t('assignments.tabs.label', 'Assignment sections')} idPrefix={tabId} />}
            aside={<AskBee chat={chat} t={t} />}>
            <div data-testid="cowork-task-view" data-status={facts.status}>
                {tabs.map(({ id }) => (
                    <div key={id} id={tabPanelId(tabId, id)} role="tabpanel" aria-labelledby={uiTabId(tabId, id)} tabIndex={0} hidden={id !== current}
                        className={id === current ? 'flex min-w-0 flex-col gap-6 outline-none' : 'hidden'}>
                        {panels[id]}
                    </div>
                ))}
            </div>
            <div className="mt-8 border-t border-[var(--ui-border)] lg:hidden"><AskBee chat={chat} t={t} /></div>
        </ItemPage>
    );
}

function useTaskNavigation(panel: CoworkSheetPanelProps['panel']) {
    const initial: AssignmentTab = panel.kind === 'task' && panel.focus === 'steps' ? 'steps' : 'overview';
    const [tab, setTab] = useState<AssignmentTab>(initial);
    const [setting, setSetting] = useState<SettingRowId | null>(null);
    const tabId = useId();
    // Opened by something on the page (a link, a card, the conversation): the focus follows to the tab.
    const openTab = (next: AssignmentTab) => {
        setTab(next);
        queueMicrotask(() => document.getElementById(uiTabId(tabId, next))?.focus());
    };
    return { tabId, tab, setTab, openTab, setting, setSetting };
}

function OwnTask(props: OwnProps) {
    const facts = useTaskFacts(props.item);
    return <TaskMain {...props} facts={facts} />;
}

function CoworkTaskView(props: CoworkSheetPanelProps) {
    const { t } = useTranslation();
    const id = props.panel.kind === 'task' ? props.panel.id : '';
    const item = useCoworkItem(id);
    const back = <TaskBack onBack={props.close} />;
    const ask = (message: string) => props.fillComposer(message, 'ask');
    if (item.isPending) return <CoworkPendingPage waitForTask message={t('cowork_task.loading', 'Opening the assignment…')} ask={ask}>{back}</CoworkPendingPage>;
    // Not the reader's own: a task a colleague shared with them, or one that is gone.
    if (item.data === null) return <CoworkTaskShared {...props} />;
    if (!item.data) return <CoworkPendingPage key="unavailable" message={t('cowork_task.load_failed', 'I couldn’t open this assignment.')} ask={ask} retry={() => { void item.refetch(); }}>{back}</CoworkPendingPage>;
    return <OwnTask key={id} {...props} item={item.data} />;
}

export default CoworkTaskView;
