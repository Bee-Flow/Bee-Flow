/**
 * An owned Cowork assignment as an item page: its header and the tabs Overview, Runs, Steps, Settings.
 *
 * Overview is Bee: the orb with what the assignment is doing, its steps and the conversation (./CoworkTaskOrb.tsx,
 * ./CoworkOrbWorkspace.tsx). What Bee opens when asked (a setting, the result, "run it now") shows there, under her.
 * Whoever chose the advanced view (../coworkDisplayMode.ts) gets the plain overview instead: status, actions, what
 * waits and the latest result, with "Ask Bee" beside the page. The other tabs are the same for everyone, and have
 * "Ask Bee" beside them.
 */
import { type SetStateAction, type ReactNode, useEffect, useId, useState } from 'react';
import { beeTransition } from '../beeTransition';
import { useCoworkMode } from '../coworkDisplayMode';
import { canTry } from '../coworkPlanModel';
import { teamworkRequest } from '../coworkTeamworkRequest';
import type { CoworkGlobalDestination } from '@/api/coworkProposals';
import { administersOrg } from '../coworkViewer';
import { TaskBack } from '../CoworkPageFrame';
import CoworkPendingPage from '../CoworkPendingPage';
import { useTakePendingQuestion } from '../usePendingBeeDraft';
import type { CoworkSheetPanelProps } from '../coworkSheetPanels';
import CoworkOrbComposer from './CoworkOrbComposer';
import useTaskConversation, { type TaskConversation } from './useTaskConversation';
import CoworkTaskBee from './CoworkTaskBee';
import { isSetting, type OrbView } from './CoworkTaskOrb';
import CoworkTaskChange from './CoworkTaskChange';
import { CoworkTaskActions } from './CoworkTaskHeader';
import CoworkTaskHistory, { DeleteTask } from './CoworkTaskHistory';
import { NowOfTask, RunHistory, StatusLine } from './CoworkTaskNow';
import CoworkTaskPeople, { type PeopleRowId } from './CoworkTaskPeople';
import CoworkTaskSettings from './CoworkTaskSettings';
import CoworkTaskShared from './CoworkTaskShared';
import CoworkTaskSteps from './CoworkTaskSteps';
import type { TaskTab } from './CoworkTaskTabs';
import useTaskFacts, { type Facts } from './useTaskFacts';
import { Failure } from './taskUi';
import { useEntitlements } from '../../licensing/EntitlementsContext';
import { useCoworkItem, useCoworkItemActions } from '@/api/coworkTask';
import { useCoworkShares } from '@/api/coworkShares';
import { useCoworkAgents } from '@/api/queries/coworkReads';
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

/** Where Bee sends the reader outside this assignment: the home, Teamwork, the admin rules, preferences, templates. True when it did. */
function useGlobalRoutes({ item, open, user, fillComposer, t }: Pick<OwnProps, 'item' | 'open' | 'user' | 'fillComposer'> & { t: TranslateFn }) {
    return (next: OrbView | PeopleRowId | CoworkGlobalDestination, message: string, section: string | undefined, reply: (text: string) => void): next is CoworkGlobalDestination => {
        if (goHome(next)) { fillComposer(message, homeTransfers[next]); return true; }
        if (next === 'teamwork') { open(teamworkRequest(message, item.id, true) ?? {kind: 'teamwork'}); return true; }
        if (next === 'org') {
            if (administersOrg(user)) open({kind: 'org', section});
            else reply(t('cowork_panels.org.not_admin', 'Only administrators of your organisation can see and change these rules.'));
            return true;
        }
        if (next === 'preferences' || next === 'templates') { open({kind: next === 'preferences' ? 'settings' : next, section}); return true; }
        return false;
    };
}

function guidedSetting(view: OrbView) { return isSetting(view) ? view : 'what'; }

function needsRecovery(next: OrbView, facts: Facts) {
    if (next === 'run') return !!facts.heldBy;
    return next === 'resume' && facts.cards.some(card => card.kind === 'sign_in' && !card.connection?.canResume);
}

/** Where what Bee names opens: with Bee under her on Overview, in the advanced view as a tab. */
/**
 * "Test it" in the conversation starts the test (it changes and sends nothing), instead of opening a page with a
 * button that does: Bee shows it running on the Overview. False where the steps cannot be tested now.
 */
function startedTest(nav: Nav, withBee: boolean, facts: Facts): boolean {
    if (!facts.plan || !canTry(facts.plan) || facts.live) return false;
    facts.tryOut.start.mutate();
    if (withBee) { nav.setTab('overview'); nav.setView('overview'); } else nav.openTab('overview');
    return true;
}

function conversationRoutes({ nav, withBee, facts, goElsewhere, reply }: {
    nav: Nav; withBee: boolean; facts: Facts; goElsewhere: ReturnType<typeof useGlobalRoutes>; reply: (text: string) => void;
}) {
    return (next: OrbView | PeopleRowId | CoworkGlobalDestination, message = '', section?: string) => {
        if (goElsewhere(next, message, section, reply)) return;
        if (peopleDestination(next)) {
            nav.askAccess(next, message);
            return withBee ? nav.openView('people') : nav.openTab('settings');
        }
        if (next === 'people') nav.setPeople(null);
        if (next === 'test' && startedTest(nav, withBee, facts)) return;
        if (withBee) {
            nav.setTab('overview');
            return nav.setView(needsRecovery(next, facts) ? 'overview' : next);
        }
        if (isSetting(next)) nav.setSetting(next);
        nav.openTab(next === 'people' || isSetting(next) ? 'settings' : TAB_OF[next] ?? 'overview');
    };
}

/** A question asked before the page was there (on the home, or while it opened) is sent once the conversation is free. */
function usePendingQuestion(panel: CoworkSheetPanelProps['panel'], chat: TaskConversation) {
    const send = chat.send;
    const takePending = useTakePendingQuestion();
    const dialogPending = chat.dialog.isPending;
    useEffect(() => {
        if (dialogPending || panel.kind !== 'task') return;
        const question = panel.takeQuestion?.() || takePending();
        if (question) send(question, {keepDraft: true});
    }, [panel, send, takePending, dialogPending]);
}

/** What every part of the page works with. */
interface PageParts {
    item: CoworkItem; facts: Facts; nav: Nav; chat: TaskConversation; mayPlan: boolean; agentName: string | null; locale: string; t: TranslateFn;
    open: CoworkSheetPanelProps['open']; close: () => void; rebuild: () => void; share: () => void;
    select: ReturnType<typeof conversationRoutes>;
}

const tryOutOf = (facts: Facts) => ({ state: facts.tryOut.state, starting: facts.startingTest, error: facts.tryOut.error, onStart: () => facts.tryOut.start.mutate() });

/** The advanced view's Overview: status, actions, what waits and the latest result. */
function PlainOverview({ page: { item, facts, nav, mayPlan, open, close, share, locale, t } }: { page: PageParts }) {
    return <>
        <StatusLine item={item} facts={facts} t={t} />
        <TopOfTask item={item} facts={facts} onRun={() => nav.openTab('overview')} onShare={share} onGone={close} t={t} />
        <NowOfTask item={item} facts={facts} mayPlan={mayPlan} open={open} locale={locale} t={t} onChange={() => { nav.setSetting('what'); nav.openTab('settings'); }} />
    </>;
}

/** Overview with Bee: her workspace, and under her the one part of the assignment she was asked to open. */
function BeeOverview({ page: { item, facts, nav, chat, mayPlan, agentName, open, close, rebuild, select, locale, t } }: { page: PageParts }) {
    const { view, setView, openView } = nav;
    const parts: Record<TaskTab, ReactNode> = {
        result: <NowOfTask item={item} facts={facts} mayPlan={mayPlan} open={open} locale={locale} t={t} onChange={() => { nav.setSetting('what'); openView('settings', 'what'); }} />,
        settings: <CoworkTaskSettings item={item} mode={facts.mode} plan={facts.plan} mayPlan={mayPlan} focused open={guidedSetting(view)} onOpen={row => { nav.setSetting(row); if (!row) setView('overview'); }} onSaved={() => nav.setSaved(true)} onRecipients={chat.askRecipient}
            onRebuild={rebuild} onOpenTask={(id) => open({ kind: 'task', id })} live={facts.live} locale={locale} t={t} />,
        steps: <CoworkTaskSteps coworkId={item.id} mode={facts.mode} plan={facts.plan} latestRun={facts.latest} t={t} requested={view === 'test' || view === 'compare' ? view : undefined} live={facts.live} readOnly={false}
            controlsOnly={!!facts.plan?.draft} onRebuild={rebuild} agentName={agentName} tryOut={tryOutOf(facts)} />,
        people: <CoworkTaskPeople onAccessSaved={() => { setView('overview'); chat.setReply(t('cowork_task.share.saved', 'Access updated.')); }} onTeamwork={(mode, message) => open({kind: 'teamwork', request: {mode, message, itemId: item.id}})}
            focused key={nav.accessTurn.n} request={nav.accessTurn.message} coworkId={item.id} title={item.title} open={nav.people} onOpen={nav.setPeople} onGone={close} t={t} />,
        history: <CoworkTaskHistory item={item} plan={facts.plan} onGone={close} t={t}>
            <RunHistory itemId={item.id} facts={facts} onSteps={() => openView('steps')} t={t} />
        </CoworkTaskHistory>,
    };
    return <CoworkTaskBee onGone={close} chat={chat} item={item} facts={facts} view={view} saved={nav.saved} setView={setView} parts={parts} t={t}
        heading={<StatusLine item={item} facts={facts} testId="cowork-task-header" t={t} />}
        actions={<CoworkTaskActions item={item} heldBy={facts.heldBy} expanded busy={chat.busy}
            onRunNow={() => select('run')} onToggle={() => select(item.isActive === false ? 'resume' : 'pause')} onShare={() => select('share')}
            onDelete={() => select('delete')} t={t} />} />;
}

function RunsTab({ page: { item, facts, nav, close, t } }: { page: PageParts }) {
    return <CoworkTaskHistory item={item} plan={facts.plan} onGone={close} t={t}>
        <RunHistory itemId={item.id} facts={facts} onSteps={() => nav.openTab('steps')} t={t} />
    </CoworkTaskHistory>;
}

function StepsTab({ page: { item, facts, nav, agentName, rebuild, t } }: { page: PageParts }) {
    return <>
        <CoworkTaskChange coworkId={item.id} draft={facts.plan?.draft} approved={!!facts.plan?.upToDate} live={facts.live} onSetting={row => { nav.setSetting(row); nav.openTab('settings'); }} t={t} />
        <div className={facts.live ? undefined : 'peer-open/change:hidden'}>
            <CoworkTaskSteps coworkId={item.id} mode={facts.mode} plan={facts.plan} latestRun={facts.latest} t={t} live={facts.live} readOnly={false} controlsOnly={false} onRebuild={rebuild}
                agentName={agentName} tryOut={tryOutOf(facts)} />
        </div>
    </>;
}

function SettingsTab({ page: { item, facts, nav, chat, mayPlan, open, close, rebuild, locale, t } }: { page: PageParts }) {
    return <>
        <CoworkTaskSettings item={item} mode={facts.mode} plan={facts.plan} mayPlan={mayPlan} focused={false} open={nav.setting} onOpen={nav.setSetting} onSaved={() => undefined} onRecipients={chat.askRecipient}
            onRebuild={rebuild} onOpenTask={(id) => open({ kind: 'task', id })} live={facts.live} locale={locale} t={t} />
        <CoworkTaskPeople onAccessSaved={() => chat.setReply(t('cowork_task.share.saved', 'Access updated.'))} onTeamwork={(mode, message) => open({kind: 'teamwork', request: {mode, message, itemId: item.id}})}
            focused={false} key={nav.accessTurn.n} request={nav.accessTurn.message} coworkId={item.id} title={item.title} open={nav.people} onOpen={nav.setPeople} onGone={close} t={t} />
    </>;
}

function TabContent({ id, withBee, page }: { id: AssignmentTab; withBee: boolean; page: PageParts }) {
    if (id === 'runs') return <RunsTab page={page} />;
    if (id === 'steps') return <StepsTab page={page} />;
    if (id === 'settings') return <SettingsTab page={page} />;
    return withBee ? <BeeOverview page={page} /> : <PlainOverview page={page} />;
}

function TaskMain({ item, facts, panel, open, close, user, fillComposer }: OwnProps & { facts: Facts }) {
    const { t, locale } = useTranslation();
    const mayPlan = useMayPlan();
    const agents = useCoworkAgents(facts.mode === 'agent');
    // With Bee (the orb, or chat only): what she opens shows under her, on Overview. Advanced: it opens as a tab.
    const withBee = useCoworkMode() !== 'advanced';
    const nav = useTaskNavigation(panel, withBee);
    const rebuild = () => {
        const making = facts.maker.start(false, facts.plan?.automationId ?? undefined);
        if (withBee) void making.then(plan => {
            if (plan?.triedResult && !plan.upToDate) nav.setView(current => current === 'overview' ? 'review' : current);
        });
        // On the Overview Bee shows the steps being made and tested; elsewhere the old result would stand there unchanged.
        if (withBee) { nav.setTab('overview'); nav.setView('overview'); } else nav.openTab('overview');
    };
    const goElsewhere = useGlobalRoutes({ item, open, user, fillComposer, t });
    const select = conversationRoutes({ nav, withBee, facts, goElsewhere, reply: (text) => chat.setReply(text) });
    const underBee = withBee && nav.tab === 'overview';
    const chat = useTaskConversation({ item, plan: facts.plan, view: underBee ? nav.view : VIEW_OF[nav.tab], live: facts.live,
        select, openTask: (id, shared) => open({kind: shared ? 'shared' : 'task', id}), rebuild, t });
    usePendingQuestion(panel, chat);
    const share = () => { nav.setPeople('share'); nav.openTab('settings'); };
    const page: PageParts = { item, facts, nav, chat, mayPlan, locale, t, open, close, rebuild, share, select,
        agentName: agents.find((a) => a.id === item.agentId)?.name ?? null };
    const tabs = tabsOf(t);
    // Beside Bee nothing is shown twice: only the tab on screen is there. Advanced keeps every tab's place.
    const shown = (id: AssignmentTab) => !withBee || id === nav.tab;
    return (
        <ItemPage header={<AssignmentHeader item={item} onBack={close} onShare={share} t={t} />}
            tabs={<Tabs items={tabs} value={nav.tab} onChange={nav.setTab} label={t('assignments.tabs.label', 'Assignment sections')} idPrefix={nav.tabId} />}
            aside={underBee ? undefined : <AskBee chat={chat} t={t} />}>
            <div data-testid={withBee ? undefined : 'cowork-task-view'} data-status={facts.status}>
                {tabs.map(({ id }) => (
                    <div key={id} id={tabPanelId(nav.tabId, id)} role="tabpanel" aria-labelledby={uiTabId(nav.tabId, id)} tabIndex={0} hidden={id !== nav.tab}
                        className={id === nav.tab ? 'flex min-w-0 flex-col gap-6 outline-none' : 'hidden'}>
                        {shown(id) && <TabContent id={id} withBee={withBee} page={page} />}
                    </div>
                ))}
            </div>
            {!underBee && <div className="mt-8 border-t border-[var(--ui-border)] lg:hidden"><AskBee chat={chat} t={t} /></div>}
        </ItemPage>
    );
}

function useTaskNavigation(panel: CoworkSheetPanelProps['panel'], withBee: boolean) {
    const focus = panel.kind === 'task' ? panel.focus : undefined;
    // "At its steps": with Bee they are in her workspace on Overview; advanced has them as a tab.
    const [tab, setTab] = useState<AssignmentTab>(focus === 'steps' && !withBee ? 'steps' : 'overview');
    const [view, choose] = useState<OrbView>(focus === 'review' ? 'review' : focus === 'result' ? 'result' : 'overview');
    const [saved, setSaved] = useState(false);
    const [setting, setSetting] = useState<SettingRowId | null>(null);
    const [people, setPeople] = useState<PeopleRowId | null>(null);
    const [accessTurn, setAccessTurn] = useState({message: '', n: 0});
    const tabId = useId();
    const setView = (next: SetStateAction<OrbView>) => beeTransition(() => { setSaved(false); choose(next); });
    // Opened by something on the page (a link, a card, the conversation): the focus follows to the tab.
    const openTab = (next: AssignmentTab) => {
        setTab(next);
        queueMicrotask(() => document.getElementById(uiTabId(tabId, next))?.focus());
    };
    /** Open a part of the assignment under Bee: a setting by its row, the steps in her workspace, the rest by name. */
    const openView = (next: TaskTab, row: SettingRowId = 'what') => {
        setTab('overview');
        setView(next === 'settings' ? row : next === 'steps' ? 'overview' : next);
    };
    /** Bee was asked about who can open the assignment: the row it is about, with the request in it. */
    const askAccess = (row: PeopleRowId, message: string) => {
        setAccessTurn(turn => ({message, n: turn.n + 1}));
        setPeople(row);
    };
    return { tabId, tab, setTab, openTab, view, setView, openView, setting, setSetting, saved, setSaved, people, setPeople, accessTurn, askAccess };
}

type Nav = ReturnType<typeof useTaskNavigation>;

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
    if (item.isPending) return <CoworkPendingPage waitForTask message={t('cowork_task.loading', 'Opening the task…')} ask={ask}>{back}</CoworkPendingPage>;
    // Not the reader's own: a task a colleague shared with them, or one that is gone.
    if (item.data === null) return <CoworkTaskShared {...props} />;
    if (!item.data) return <CoworkPendingPage key="unavailable" message={t('cowork_task.load_failed', 'I couldn’t open this task.')} ask={ask} retry={() => { void item.refetch(); }}>{back}</CoworkPendingPage>;
    return <OwnTask key={id} {...props} item={item.data} />;
}

export default CoworkTaskView;
