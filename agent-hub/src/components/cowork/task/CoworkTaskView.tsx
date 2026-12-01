/**
 * An owned Cowork assignment as an item page: its header (with what can be done with it, ./TaskQuickActions.tsx) and
 * the tabs Overview, Runs, Steps, Settings.
 *
 * Overview is Bee: the orb with what the assignment is at (./taskMoment.ts), its steps and the conversation
 * (./CoworkTaskBee.tsx). What Bee opens when asked (a setting, the result, "run it now") shows there, under her.
 * Whoever chose the advanced view (../coworkDisplayMode.ts) gets the plain overview instead: status, the same line and
 * next step, what waits and the latest result, with "Ask Bee" beside the page. The other tabs are the same for
 * everyone, and have "Ask Bee" beside them.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useCoworkMode } from '../coworkDisplayMode';
import { canTry } from '../coworkPlanModel';
import { teamworkRequest } from '../coworkTeamworkRequest';
import type { CoworkGlobalDestination } from '@/api/coworkProposals';
import { administersOrg } from '../coworkViewer';
import CoworkPendingPage from '../CoworkPendingPage';
import { useTakePendingQuestion } from '../usePendingBeeDraft';
import { pageName, type CoworkSheetPanelProps } from '../coworkSheetPanels';
import CoworkOrbComposer from './CoworkOrbComposer';
import useTaskConversation, { type TaskConversation } from './useTaskConversation';
import CoworkTaskBee from './CoworkTaskBee';
import CoworkOperationReview from './CoworkOperationReview';
import { isOperation, isSetting, type OrbView } from './CoworkTaskOrb';
import CoworkTaskChange from './CoworkTaskChange';
import { CoworkTaskActions } from './CoworkTaskHeader';
import CoworkTaskHistory, { DeleteTask } from './CoworkTaskHistory';
import { NowOfTask, RunHistory, StatusLine } from './CoworkTaskNow';
import CoworkTaskPeople, { type PeopleRowId } from './CoworkTaskPeople';
import CoworkTaskSettings, { SETTING_DRAFTS } from './CoworkTaskSettings';
import CoworkTaskShared from './CoworkTaskShared';
import CoworkTaskSteps from './CoworkTaskSteps';
import type { TaskTab } from './orbViews';
import MomentActions, { type MomentDoes } from './MomentActions';
import ProposalReview from './ProposalReview';
import { MoreActions, QuickButtons } from './TaskQuickActions';
import type { TaskMoment } from './taskMoment';
import { forgetTask, useIsKept } from './taskStore';
import { useTaskActions, type TaskActions } from './useTaskActions';
import useTaskFacts, { type Facts } from './useTaskFacts';
import { useMoment } from './useMoment';
import { useTaskNavigation, type AssignmentTab, type Nav } from './useTaskNavigation';
import { META } from './taskUi';
import { useEntitlements } from '../../licensing/EntitlementsContext';
import { useCoworkItem } from '@/api/coworkTask';
import { useCoworkShares } from '@/api/coworkShares';
import { useCoworkAgents } from '@/api/queries/coworkReads';
import { useTranslation } from '@/hooks/useTranslation';
import type { CoworkItem } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { HomeChip, type ItemHome } from '@/ui/HomeChip';
import { ItemPage } from '@/ui/PageTemplates';
import { PageHeader } from '@/ui/PageHeader';
import { Tabs, tabId as uiTabId, tabPanelId } from '@/ui/Tabs';

/** `onGone`: it is deleted or given away, so nothing of it is read any more. */
type OwnProps = CoworkSheetPanelProps & { item: CoworkItem; onGone: () => void };

/** Whether the organisation has automations: then a task may get fixed steps. */
function useMayPlan(): boolean {
    const ent = useEntitlements() as { loading: boolean; can?: (id: string) => boolean };
    return !ent.loading && typeof ent.can === 'function' && ent.can('automations');
}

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
function AskBee({ page: { chat, facts, nav, t } }: { page: PageParts }) {
    return (
        <section className="cowork-ask-bee flex h-full min-h-0 flex-col gap-2 p-4" aria-label={t('assignments.ask_bee', 'Ask Bee')}>
            <h2 className="m-0 text-[length:var(--ui-text-md)] font-semibold text-[var(--ui-text)]">{t('assignments.ask_bee', 'Ask Bee')}</h2>
            <p className="m-0 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]">{t('assignments.ask_bee_hint', 'Ask a question about this assignment, or tell Bee what to change.')}</p>
            <CoworkOrbComposer chat={chat} makesSteps={!!facts.plan?.draft && !facts.plan.upToDate} live={facts.live || !facts.plan}
                onSeeChange={nav.tab === 'overview' ? undefined : () => nav.openTab('overview')} />
        </section>
    );
}

function useTabs(item: CoworkItem, t: TranslateFn): Array<{ id: AssignmentTab; label: string; dot?: string }> {
    const unsaved = useIsKept(item.id, SETTING_DRAFTS);
    return [
        { id: 'overview', label: t('assignments.tabs.overview', 'Overview') },
        { id: 'runs', label: t('assignments.tabs.runs', 'Runs') },
        { id: 'steps', label: t('cowork_task.steps.heading', 'Steps') },
        { id: 'settings', label: t('cowork_task.set.heading', 'Settings'), ...(unsaved ? { dot: t('cowork_task.set.unsaved', 'Not saved yet') } : {}) },
    ];
}

/** A row of Settings that was asked for has the focus: after the menu it was asked from gave it back. */
function focusRow(id: string) {
    window.setTimeout(() => document.querySelector<HTMLElement>(`[data-row="${id}"]`)?.focus({ preventScroll: true }), 0);
}

/** What the header's menu opens. */
function openFromMenu({ nav }: PageParts, what: Parameters<Parameters<typeof MoreActions>[0]['onOpen']>[0]) {
    switch (what) {
        case 'delete': return nav.setView('delete');
        case 'runs': return nav.openTab('runs');
        case 'settings': return nav.openTab('settings');
        case 'when': nav.setSetting('when'); nav.openTab('settings'); return focusRow('when');
        default: nav.setPeople(what); nav.openTab('settings'); return focusRow(what);
    }
}

/** The assignment's header: Cowork / its name, who can open it, and what can be done with it. */
function AssignmentHeader({ page }: { page: PageParts }) {
    const { item, facts, actions, close, share, t } = page;
    const shares = useCoworkShares(item.id, true).query.data ?? [];
    const home: ItemHome = shares.length > 0 ? { kind: 'people', count: shares.length } : { kind: 'private' };
    return <PageHeader title={item.title || t('cowork_task.head.untitled', 'Untitled assignment')} crumbs={[{ label: t('sidebar.cowork', 'Cowork'), onClick: close }]}
        home={<HomeChip home={home} onClick={share} />}
        secondary={<QuickButtons item={item} facts={facts} actions={actions} t={t} />}
        more={<MoreActions facts={facts} onOpen={(what) => openFromMenu(page, what)} t={t} />} />;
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

/**
 * "Test it" in the conversation starts the test (it changes and sends nothing), instead of opening a page with a
 * button that does: it is shown running on the Overview. False where the steps cannot be tested now.
 */
function startedTest(nav: Nav, withBee: boolean, facts: Facts): boolean {
    if (!facts.plan || !canTry(facts.plan) || facts.live) return false;
    facts.startTest();
    if (withBee) nav.setView('overview'); else nav.openTab('overview');
    return true;
}

/** Where what Bee names opens: with Bee under her on Overview, in the advanced view as a tab. */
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
        // Asked before it is done, in both views on the Overview; what holds it back is already said there.
        if (withBee || isOperation(next)) return nav.setView(needsRecovery(next, facts) ? 'overview' : next);
        if (isSetting(next)) nav.setSetting(next);
        nav.openTab(next === 'people' || isSetting(next) ? 'settings' : TAB_OF[next] ?? 'overview');
    };
}

/** A question asked before the page was there (on the home, or while it opened) is sent once the steps are known and the conversation is free. */
function usePendingQuestion(panel: CoworkSheetPanelProps['panel'], chat: TaskConversation, ready: boolean) {
    const send = chat.send;
    const takePending = useTakePendingQuestion();
    const dialogPending = chat.dialog.isPending;
    useEffect(() => {
        if (!ready || dialogPending || panel.kind !== 'task') return;
        const question = panel.takeQuestion?.() || takePending();
        if (question) send(question, {keepDraft: true});
    }, [panel, send, takePending, dialogPending, ready]);
}

/** What every part of the page works with. */
interface PageParts {
    item: CoworkItem; facts: Facts; nav: Nav; chat: TaskConversation; moment: TaskMoment; does: MomentDoes; actions: TaskActions;
    mayPlan: boolean; agentName: string | null; locale: string; t: TranslateFn;
    open: CoworkSheetPanelProps['open']; close: () => void; gone: () => void; rebuild: () => void; share: () => void;
    select: ReturnType<typeof conversationRoutes>;
}

const tryOutOf = (facts: Facts) => ({ state: facts.tryOut.state, starting: facts.startingTest, error: facts.tryOut.error, onStart: facts.startTest });

/** What is asked before it is done: to run, pause, resume or delete it; null while nothing is asked. */
function Asked({ page: { item, facts, nav, actions, gone, t } }: { page: PageParts }) {
    const { view } = nav;
    const back = () => nav.setView('overview');
    if (view === 'delete') return <DeleteTask item={item} onGone={gone} onCancel={back} t={t} />;
    if (view !== 'run' && view !== 'pause' && view !== 'resume') return null;
    return <CoworkOperationReview operation={view} item={item} plan={facts.plan} heldBy={facts.heldBy} actions={actions} onDone={back} t={t} />;
}

const now = ({ item, facts, mayPlan, open, nav, chat, locale, t }: PageParts): ReactNode => (
    <NowOfTask item={item} facts={facts} mayPlan={mayPlan} open={open} locale={locale} t={t}
        // Said and done: what was decided on is gone, so Bee is shown with where it stands now.
        say={(line) => { chat.say(line); if (nav.view === 'review' || nav.view === 'result') nav.setView('overview'); }}
        onRuns={() => nav.openTab('runs')} onChange={() => nav.openSetting('what')} />
);

/** Moments whose line and next step are on a card or a preview on the page already: the advanced view does not say them twice. */
const ON_A_CARD: ReadonlySet<TaskMoment['kind']> = new Set<TaskMoment['kind']>(['stale', 'making', 'changing', 'testing', 'running', 'starting', 'stopping', 'change_ready', 'approve', 'first_test', 'sign_in', 'send', 'review', 'setup', 'fix', 'repair', 'colleague', 'result', 'scheduled', 'pending']);

/** What is on a card is told there. A failed test is, when its card is there: not twice, with two pairs of buttons. */
const onACard = (kind: TaskMoment['kind'], { cards }: Facts): boolean =>
    ON_A_CARD.has(kind) || (kind === 'test_failed' && cards.some((card) => card.problem === 'tried_failed'));

/** The latest result stands under the line already; what a failed run did is on another tab. */
const resultBelow = (action: TaskMoment['more'][number], { kind }: TaskMoment): boolean => action.do === 'open' && action.view === 'result' && kind !== 'failed';

/** The advanced view's Overview: the status, the same line and next step as the orb, what waits and the latest result. */
function PlainOverview({ page }: { page: PageParts }) {
    const { item, facts, nav, chat, moment, does, t } = page;
    const carded = onACard(moment.kind, facts);
    return <>
        <StatusLine item={item} facts={facts} testId="cowork-task-header" t={t} />
        {isOperation(nav.view) && <Asked page={page} />}
        {!carded && <div className="flex flex-col items-start gap-2" data-moment={moment.kind}>
            <p role="status" className={META}>{moment.message}</p>
            <MomentActions moment={{ ...moment, more: moment.more.filter((action) => !resultBelow(action, moment)) }} does={does} t={t} />
        </div>}
        {!facts.live && nav.tab === 'overview' && <ProposalReview chat={chat} draft={facts.plan?.draft} t={t} />}
        {now(page)}
        {carded && <MomentActions moment={{ ...moment, primary: null, more: moment.more.filter((action) => action.do === 'ask') }} does={does} t={t} />}
    </>;
}

function access({ item, nav, open, gone, t }: PageParts, focused: boolean, onAccessSaved: () => void): ReactNode {
    return <CoworkTaskPeople onAccessSaved={onAccessSaved} onTeamwork={(mode, message) => open({kind: 'teamwork', request: {mode, message, itemId: item.id}})}
        focused={focused} key={nav.accessTurn.n} request={nav.accessTurn.message} coworkId={item.id} title={item.title} open={nav.people} onOpen={nav.setPeople} onGone={gone} t={t} />;
}

/** Overview with Bee: her workspace, and under her the one part of the assignment she was asked to open. */
function BeeOverview({ page }: { page: PageParts }) {
    const { item, facts, nav, chat, moment, does, actions, mayPlan, agentName, open, rebuild, select, locale, t } = page;
    const { view, setView, openView } = nav;
    const saved = () => { setView('overview'); chat.say(t('cowork_task.talk.saved_setting', 'Saved.')); };
    const parts: Record<TaskTab, ReactNode> = {
        result: <>{!facts.live && <ProposalReview chat={chat} draft={facts.plan?.draft} t={t} />}{now(page)}</>,
        settings: <CoworkTaskSettings item={item} mode={facts.mode} plan={facts.plan} mayPlan={mayPlan} focused open={guidedSetting(view)} onOpen={row => { nav.setSetting(row); if (!row) setView('overview'); }} onSaved={saved} onRecipients={chat.askRecipient}
            onRebuild={rebuild} onOpenTask={(id) => open({ kind: 'task', id })} live={facts.live} locale={locale} t={t} />,
        steps: <CoworkTaskSteps coworkId={item.id} mode={facts.mode} plan={facts.plan} latestRun={facts.latest} runs={facts.runs.length} t={t} requested={view === 'test' || view === 'compare' ? view : undefined} live={facts.live} readOnly={false}
            controlsOnly={!!facts.plan?.draft} onRebuild={rebuild} agentName={agentName} tryOut={tryOutOf(facts)} here={facts.here.tryState ?? null} lastTest={facts.lastTest} />,
        people: access(page, true, () => { setView('overview'); chat.say(t('cowork_task.share.saved', 'Access updated.')); }),
        history: <CoworkTaskHistory item={item} plan={facts.plan} t={t}>
            <RunHistory itemId={item.id} facts={facts} onSteps={() => openView('steps')} t={t} />
        </CoworkTaskHistory>,
    };
    return <CoworkTaskBee chat={chat} item={item} facts={facts} view={view} setView={setView} moment={moment} does={does} parts={parts} operation={<Asked page={page} />} onRuns={() => nav.openTab('runs')} t={t}
        heading={<StatusLine item={item} facts={facts} testId="cowork-task-header" t={t} />}
        actions={<CoworkTaskActions item={item} heldBy={facts.heldBy} busy={chat.busy || actions.busy}
            onRunNow={() => select('run')} onToggle={() => select(item.isActive === false ? 'resume' : 'pause')} onShare={() => select('share')}
            onDelete={() => select('delete')} t={t} />} />;
}

function RunsTab({ page: { item, facts, nav, t } }: { page: PageParts }) {
    return <CoworkTaskHistory item={item} plan={facts.plan} t={t}>
        <RunHistory itemId={item.id} facts={facts} onSteps={() => nav.openTab('steps')} t={t} />
    </CoworkTaskHistory>;
}

function StepsTab({ page: { item, facts, nav, agentName, rebuild, chat, t } }: { page: PageParts }) {
    return <>
        {nav.tab === 'steps' && <CoworkTaskChange chat={chat} draft={facts.plan?.draft} approved={!!facts.plan?.upToDate} live={facts.live} t={t} />}
        <CoworkTaskSteps coworkId={item.id} mode={facts.mode} plan={facts.plan} latestRun={facts.latest} runs={facts.runs.length} t={t} live={facts.live} readOnly={false} controlsOnly={false} onRebuild={rebuild}
            agentName={agentName} tryOut={tryOutOf(facts)} here={facts.here.tryState ?? null} lastTest={facts.lastTest} />
    </>;
}

function SettingsTab({ page }: { page: PageParts }) {
    const { item, facts, nav, chat, mayPlan, open, rebuild, locale, t } = page;
    return <>
        <CoworkTaskSettings item={item} mode={facts.mode} plan={facts.plan} mayPlan={mayPlan} focused={false} open={nav.setting} onOpen={nav.setSetting} onSaved={() => undefined} onRecipients={chat.askRecipient}
            onRebuild={rebuild} onOpenTask={(id) => open({ kind: 'task', id })} live={facts.live} locale={locale} t={t} />
        {access(page, false, () => chat.say(t('cowork_task.share.saved', 'Access updated.')))}
    </>;
}

function TabContent({ id, withBee, page }: { id: AssignmentTab; withBee: boolean; page: PageParts }) {
    if (id === 'runs') return <RunsTab page={page} />;
    if (id === 'steps') return <StepsTab page={page} />;
    if (id === 'settings') return <SettingsTab page={page} />;
    return withBee ? <BeeOverview page={page} /> : <PlainOverview page={page} />;
}

/** Make the steps again and show that on Overview; then what came out of it, for its owner to decide on. */
function useRebuild(facts: Facts, nav: Nav, withBee: boolean) {
    return () => {
        const making = facts.startMaking();
        if (!withBee) return nav.openTab('overview');
        void making.then(plan => {
            if (plan?.triedResult && !plan.upToDate) nav.setView(current => current === 'overview' ? 'review' : current);
        });
        // On the Overview Bee shows the steps being made and tested; elsewhere the old result would stand there unchanged.
        nav.setView('overview');
    };
}

/** Where a change that is ready is shown with its Approve: the Overview (with Bee: her workspace), and the Steps tab. */
function showsChange(nav: Nav, underBee: boolean): boolean {
    if (nav.tab === 'steps') return true;
    return nav.tab === 'overview' && (!underBee || nav.view === 'overview' || nav.view === 'edit' || nav.view === 'review');
}

/** Everything the parts of the page work with, put together once. */
function usePage({ item, facts, panel, open: openPage, close, user, fillComposer, onGone }: OwnProps & { facts: Facts }) {
    const { t, locale } = useTranslation();
    const mayPlan = useMayPlan();
    const agents = useCoworkAgents(facts.mode === 'agent');
    // With Bee (the orb): what she opens shows under her, on Overview. Advanced: it opens as a tab.
    const withBee = useCoworkMode() !== 'advanced';
    const nav = useTaskNavigation(panel, withBee);
    const rebuild = useRebuild(facts, nav, withBee);
    // A card that says "open the assignment" while it is open shows the part it means.
    const open: OwnProps['open'] = (next) => (next.kind === 'task' && next.id === item.id ? nav.show(next.focus) : openPage(next));
    const goElsewhere = useGlobalRoutes({ item, open, user, fillComposer, t });
    const select = conversationRoutes({ nav, withBee, facts, goElsewhere, reply: (text) => chat.say(text) });
    const underBee = withBee && nav.tab === 'overview';
    const chat = useTaskConversation({ item, plan: facts.plan, job: facts.job, view: underBee || isOperation(nav.view) ? nav.view : VIEW_OF[nav.tab], live: facts.live, changeShown: showsChange(nav, underBee),
        select, openTask: (id, shared) => open({kind: shared ? 'shared' : 'task', id}), rebuild, t });
    usePendingQuestion(panel, chat, facts.planReady);
    const actions = useTaskActions({ item, facts, nav, withBee, say: chat.say });
    const { moment, does } = useMoment({ item, facts, nav, chat, actions, withBee, rebuild });
    const page: PageParts = { item, facts, nav, chat, moment, does, actions, mayPlan, locale, t, open, close, rebuild, select,
        gone: () => { forgetTask(item.id); onGone(); close(); },
        share: () => { nav.setPeople('share'); nav.openTab('settings'); focusRow('share'); },
        agentName: agents.find((a) => a.id === item.agentId)?.name ?? null };
    return { page, withBee, underBee };
}

/** Back and Forward take what had the focus off the screen with its tab: the tab that is shown then has it. */
function useTabFocus({ tab, tabId }: Nav) {
    const was = useRef(tab);
    useEffect(() => {
        if (was.current === tab) return;
        was.current = tab;
        if (document.activeElement === document.body) document.getElementById(uiTabId(tabId, tab))?.focus({ preventScroll: true });
    }, [tab, tabId]);
}

function TaskMain(props: OwnProps & { facts: Facts }) {
    const { page, withBee, underBee } = usePage(props);
    const { item, facts, nav, t } = page;
    const tabs = useTabs(item, t);
    useTabFocus(nav);
    // Beside Bee nothing is shown twice: only the tab on screen is there. Advanced keeps every tab's place.
    const shown = (id: AssignmentTab) => !withBee || id === nav.tab;
    return (
        <ItemPage header={<AssignmentHeader page={page} />}
            tabs={<Tabs items={tabs} value={nav.tab} onChange={nav.setTab} label={t('assignments.tabs.label', 'Assignment sections')} idPrefix={nav.tabId} />}
            aside={underBee ? undefined : <AskBee page={page} />}>
            <div data-testid={withBee ? undefined : 'cowork-task-view'} data-status={facts.status}>
                {tabs.map(({ id }) => (
                    <div key={id} id={tabPanelId(nav.tabId, id)} role="tabpanel" aria-labelledby={uiTabId(nav.tabId, id)} tabIndex={0} hidden={id !== nav.tab}
                        className={id === nav.tab ? 'flex min-w-0 flex-col gap-6 outline-none' : 'hidden'}>
                        {shown(id) && <TabContent id={id} withBee={withBee} page={page} />}
                    </div>
                ))}
            </div>
            {!underBee && <div className="mt-8 border-t border-[var(--ui-border)] lg:hidden"><AskBee page={page} /></div>}
        </ItemPage>
    );
}

function OwnTask(props: OwnProps) {
    const facts = useTaskFacts(props.item);
    return <TaskMain {...props} facts={facts} />;
}

function CoworkTaskView(props: CoworkSheetPanelProps) {
    const { t } = useTranslation();
    const id = props.panel.kind === 'task' ? props.panel.id : '';
    const item = useCoworkItem(id);
    const [gone, setGone] = useState('');
    const page = (content: ReactNode) => (
        <ItemPage header={<PageHeader title={pageName('task', t)} crumbs={[{ label: t('sidebar.cowork', 'Cowork'), onClick: props.close }]} />}>{content}</ItemPage>
    );
    const ask = (message: string) => props.fillComposer(message, 'ask');
    // At once, before everything of Cowork is read again: what is not shown any more is not read, and answers no "not found".
    const leave = () => flushSync(() => setGone(id));
    if (gone && gone === id) return page(null);
    if (item.isPending) return page(<CoworkPendingPage waitForTask message={t('cowork_task.loading', 'Opening the assignment…')} ask={ask} />);
    // Not the reader's own: a task a colleague shared with them, or one that is gone.
    if (item.data === null) return <CoworkTaskShared {...props} />;
    if (!item.data) return page(<CoworkPendingPage key="unavailable" message={t('cowork_task.load_failed', 'I couldn’t open this assignment.')} ask={ask} retry={() => { void item.refetch(); }} />);
    return <OwnTask key={id} {...props} item={item.data} onGone={leave} />;
}

export default CoworkTaskView;
