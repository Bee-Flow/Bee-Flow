/**
 * Bee on the Cowork home. On the page (./CoworkPage.tsx) it is the orb with "Ask Bee", and the library of assignments
 * stands under it (`listBelow`, ./assignments/CoworkLibrary.tsx); the lists below are what Bee shows when asked ("what
 * needs me?", "shared with me"). Without `guided` it is the whole column of before the library, top to bottom:
 *
 *   1. the composer: the sentence, its readback, then the visible set-up and test of the new task's steps
 *      (./CoworkHomeComposer.tsx, ./CoworkHomeSetup.tsx);
 *   2. the notices: the organisation's budget from 80%, read-only mode (./CoworkHomeNotices.tsx);
 *   3. Needs you: at most three cards (./CoworkNeedCard.tsx), the rest behind "Show N more";
 *   4. Your tasks: title, status, when, next run, goal (./CoworkTaskRows.tsx);
 *   5. Shared with you, only when there is something;
 *   6. Teamwork: one quiet row that is always there, also for someone who is on no desk yet.
 *
 * A task, Templates and Teamwork are pages of their own (./CoworkPage.tsx): this column only asks for them.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Users } from 'lucide-react';
import CoworkHomeComposer from './CoworkHomeComposer';
import CoworkHomeNotices from './CoworkHomeNotices';
import CoworkNeedCard from './CoworkNeedCard';
import MailDraftsEntry, { useMailDraftsOffered } from './MailDraftsEntry';
import { NeedsOverview, type TaskFocus } from './CoworkNeedFrame';
import CoworkTaskRows, { CoworkSharedRows } from './CoworkTaskRows';
import { ENTER, LEAVE, useLeave } from './coworkMotion';
import type { NeedCardData } from './coworkNeedsModel';
import { pageName, type CoworkSheetPanel } from './coworkSheetPanels';
import { ALERT, CARD, LINK_BUTTON, LIST_ROW, META } from './coworkUi';
import useCoworkList from './useCoworkList';
import useCoworkNeedCards from './useCoworkNeedCards';
import { OngoingSetups } from './CoworkHomeSetup';
import type { FollowedTask } from './coworkHomeDraft';
import useTaskSetup from './useTaskSetup';
import { taskStatus } from './coworkTaskStatus';
import { useCoworkHome, type CoworkHome as CoworkHomeData } from '@/api/coworkHome';
import { useMyDesks } from '@/api/coworkDesks';
import { useCoworkNeedsYou } from '@/api/coworkNeedsYou';
import { useSharedWithMe } from '@/api/coworkShares';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { errorMessage } from '@/utils/caughtError';
import type { CoworkItem } from '@/api/cowork.types';

const NEEDS_SHOWN = 3;
const FLASH_MS = 5000;
const NO_LIST: NonNullable<ReturnType<typeof useCoworkList>['data']> = { items: [], maxItems: 10 };

interface NeedsSectionProps {
    cards: readonly NeedCardData[];
    onOpenTask: (itemId: string, focus?: TaskFocus) => void;
    onDone: (message: string) => void;
}

function NeedsSection({ cards, onOpenTask, onDone }: NeedsSectionProps) {
    const { t } = useTranslation();
    const [all, setAll] = useState(false);
    if (cards.length === 0) return null;
    const shown = all ? cards : cards.slice(0, NEEDS_SHOWN);
    return (
        <section aria-labelledby="cowork-needs-heading" className="flex flex-col gap-2" data-testid="cowork-needs">
            <h2 id="cowork-needs-heading" className="m-0 text-[16px] leading-6 font-semibold text-[var(--text-primary)]">{t('cowork_home.needs.heading', 'Needs you · {count}', { count: cards.length })}</h2>
            <div className={`${CARD} overflow-hidden divide-y divide-[var(--border-subtle)]`}>
                <NeedsOverview.Provider value>{shown.map((need) => <CoworkNeedCard key={need.key} need={need} onOpenTask={onOpenTask} onDone={onDone} />)}</NeedsOverview.Provider>
            </div>
            {cards.length > NEEDS_SHOWN && (
                <button type="button" className={`${LINK_BUTTON} self-start`} aria-expanded={all} onClick={() => setAll((v) => !v)}>
                    {all ? t('cowork_home.needs.fewer', 'Show fewer') : t('cowork_home.needs.more', 'Show {count} more', { count: cards.length - NEEDS_SHOWN })}
                </button>
            )}
        </section>
    );
}

function Section({ id, heading, children }: { id: string; heading: string; children: ReactNode }) {
    return (
        <section aria-labelledby={`cowork-${id}-heading`} className="flex flex-col gap-2">
            <h2 id={`cowork-${id}-heading`} className="m-0 text-[16px] leading-6 font-semibold text-[var(--text-primary)]">{heading}</h2>
            {children}
        </section>
    );
}

interface TasksSectionProps {
    list: ReturnType<typeof useCoworkList>;
    items: readonly CoworkItem[];
    cards: readonly NeedCardData[];
    home: CoworkHomeData | undefined;
    testingId: string | null;
    onOpen: (itemId: string) => void;
}

/** "Your tasks": the rows, the read's failure, or that there are none yet. */
function TasksSection({ list, items, cards, home, testingId, onOpen }: TasksSectionProps) {
    const { t } = useTranslation();
    return (
        <Section id="tasks" heading={t('cowork_home.tasks.heading', 'Your assignments')}>
            {list.error && <p role="alert" className={ALERT}>{errorMessage(list.error)}</p>}
            {items.length > 0 && <CoworkTaskRows items={items} cards={cards} home={home} testingId={testingId} onOpen={onOpen} />}
            {items.length === 0 && list.isSuccess && <p className={`m-0 ${META}`}>{t('cowork_home.tasks.empty', 'No assignments yet. Write one sentence above to start.')}</p>}
        </Section>
    );
}

/** At most this many rows under the orb; the rest are one "Advanced" away. */
const STRIP_ROWS = 3;

/**
 * Under the orb: the tasks that wait for the member (they need them, or failed), so a task is never only behind
 * "Advanced" or a question to Bee. Nothing waits: nothing shows, and the orb stands alone.
 */
function TasksStrip({ items, cards, home, onOpen, guided, embedded, listBelow }: Pick<TasksSectionProps, 'items' | 'cards' | 'home' | 'onOpen'> & { guided?: boolean; embedded: boolean; listBelow?: boolean }) {
    const { t } = useTranslation();
    // Only in the orb view of the home itself: Advanced lists every task, an embedded Bee has a task already, and
    // with the library under Bee what waits is listed there.
    if (!guided || embedded || listBelow) return null;
    const waiting = items.filter((item) => {
        const status = taskStatus(item, cards, { outcome: home?.outcomes?.[item.id] });
        return status === 'needs' || status === 'failed';
    });
    if (waiting.length === 0) return null;
    const more = waiting.length - STRIP_ROWS;
    return (
        <section className="flex flex-col gap-2" aria-labelledby="cowork-strip-heading" data-testid="cowork-tasks-strip">
            <h2 id="cowork-strip-heading" className="m-0 text-[13px] font-semibold text-[var(--text-secondary)]">{t('cowork_home.tasks.heading', 'Your assignments')}</h2>
            <CoworkTaskRows items={waiting.slice(0, STRIP_ROWS)} cards={cards} home={home} testingId={null} onOpen={onOpen} />
            {more > 0 && <p className={`m-0 ${META}`}>{t('cowork_clarity.strip_more', 'And {count} more under Advanced.', { count: more })}</p>}
        </section>
    );
}

/** Teamwork, always there: the desks the owner is on by name, or what it is for while they are on none. Opens the Teamwork page. */
function TeamworkEntry({ onOpen }: { onOpen: () => void }) {
    const { t, locale } = useTranslation();
    const desks = useMyDesks().data ?? [];
    const names = new Intl.ListFormat(locale || 'en', { style: 'long', type: 'conjunction' }).format(desks.map((desk) => desk.name));
    return (
        <Section id="teamwork" heading={pageName('teamwork', t)}>
            <button type="button" onClick={onOpen} data-testid="cowork-teamwork" className={`${CARD} ${LIST_ROW} flex items-center gap-3`}>
                <Users aria-hidden="true" size={16} className="flex-shrink-0 text-[var(--text-tertiary)]" />
                <span className="flex-1 min-w-0 flex flex-col">
                    <span className="font-medium text-[var(--text-primary)]">
                        {desks.length > 0
                            ? t('cowork_pages.home.teamwork_on', 'You work together in {names}', { names })
                            : t('cowork_pages.home.teamwork_none', 'Let your assignments work together with colleagues’ assignments')}
                    </span>
                    <span className={META}>
                        {desks.length > 0
                            ? t('cowork_pages.home.teamwork_on_sub', 'See who does what, or set up another.')
                            : t('cowork_pages.home.teamwork_none_sub', 'Nothing is set up yet. Everyone keeps their own assignment and their own apps.')}
                    </span>
                </span>
                <ChevronRight aria-hidden="true" size={16} className="flex-shrink-0 text-[var(--text-tertiary)]" />
            </button>
        </Section>
    );
}

interface Flash { text: string; on: boolean }

/** One sentence after an action, said for a few seconds; its words stay while it fades. */
function useFlash(): [Flash | null, (message: string) => void] {
    const [flash, setFlash] = useState<Flash | null>(null);
    useEffect(() => {
        if (!flash?.on) return undefined;
        const timer = setTimeout(() => setFlash((was) => (was ? { ...was, on: false } : was)), FLASH_MS);
        return () => clearTimeout(timer);
    }, [flash]);
    const say = useCallback((text: string) => setFlash({ text, on: true }), []);
    return [flash, say];
}

function FlashLine({ flash }: { flash: Flash | null }) {
    const { ref, mounted, leaving } = useLeave<HTMLParagraphElement>(!!flash?.on);
    if (!mounted || !flash) return null;
    return <p ref={ref} role="status" className={`m-0 ${META} ${leaving ? LEAVE : ENTER}`} data-testid="cowork-flash">{flash.text}</p>;
}

export interface CoworkHomeProps {
    guided?: boolean;
    /** The library of assignments stands under Bee: what waits is listed there, not a second time under the orb. */
    listBelow?: boolean;
    admin?: boolean;
    embedded?: boolean;
    context?: string;
    returnHome?: () => void;
    onAskTask?: (id: string, message: string, shared?: boolean) => void;
    onOpenTask: (itemId: string, focus?: TaskFocus) => void;
    onOpenPanel: (panel: CoworkSheetPanel) => void;
    /** A sentence to put in the composer (a template's). */
    seed?: import('./coworkSheetPanels').ComposerSeed | null;
}

function readSurface(query: {error: Error | null; isPending: boolean}, content: ReactNode, loading: string) {
    if (query.error) return <p role="alert">{query.error.message}</p>;
    if (query.isPending) return <p role="status">{loading}</p>;
    return content;
}

function orEmpty(count: number, content: ReactNode, empty: string) {
    return count ? content : empty;
}

/** Something is being said to Bee: typed, dictated or on its way. */
function isSpeaking(home: HTMLElement): boolean {
    const composer = home.querySelector<HTMLTextAreaElement>('.cowork-conversation textarea');
    return !!composer?.value.trim() || !!home.querySelector('[data-bee-pending=true], [data-dictating=true]');
}

/**
 * The set-up of the assignment that was made here: followed on the home, and opened when it is ready, unless the member
 * went elsewhere meanwhile (it then waits here) or is in the middle of a sentence (their next message opens it).
 */
function useHomeSetup({ onOpenTask, onAskTask, keep }: Pick<CoworkHomeProps, 'onOpenTask' | 'onAskTask'> & { keep: boolean }) {
    const client = useQueryClient();
    const homeElement = useRef<HTMLDivElement>(null);
    const openedDuringSetup = useRef('');
    const dismissSetup = useRef(() => {});
    const [readyTask, setReadyTask] = useState<FollowedTask | null>(null);
    const finish = useCallback((task: FollowedTask) => {
        // Home stays mounted behind other pages while setup finishes.
        const home = homeElement.current;
        if (openedDuringSetup.current === task.id) { dismissSetup.current(); return; }
        if (!home || home.closest('[hidden], [data-bee-embedded=true]')) return;
        dismissSetup.current();
        if (isSpeaking(home)) setReadyTask(task);
        else onOpenTask(task.id);
    }, [onOpenTask]);
    const { setup, begin, stop, stopError, again, dismiss, remove, removeError } = useTaskSetup(finish, { keep });
    useEffect(() => { dismissSetup.current = dismiss; });
    const created = useCallback((item: CoworkItem, sentence: string) => {
        openedDuringSetup.current = '';
        setReadyTask(null);
        void client.invalidateQueries({ queryKey: ['cowork'] });
        void begin({ ...item, sentence });
    }, [client, begin]);
    const openFromBee = (id: string) => { setReadyTask(null); onOpenTask(id); };
    const open = (id: string) => { if (setup?.status === 'running') openedDuringSetup.current = id; else dismiss(); onOpenTask(id); };
    const askFromBee = (id: string, text: string, isShared?: boolean) => {
        openedDuringSetup.current = id;
        setReadyTask(null);
        onAskTask?.(id, text, isShared);
    };
    return { homeElement, setup, setupActions: { stop, stopError, again, open, aside: dismiss, remove, removeError }, created, readyTask, openFromBee, askFromBee };
}

interface HomeSectionsProps extends Pick<TasksSectionProps, 'list' | 'cards' | 'home'> {
    items: CoworkItem[];
    flash: Flash | null;
    needs: ReactNode;
    /** Null when nobody shared anything. */
    sharedRows: ReactNode;
    onOpenTask: (itemId: string, focus?: TaskFocus) => void;
    onOpenPanel: (panel: CoworkSheetPanel) => void;
}

/** The whole column under the form: notices, what needs the member, their tasks, shared ones, mail drafts, Teamwork. */
function HomeSections({ flash, needs, list, items, cards, home, sharedRows, onOpenTask, onOpenPanel }: HomeSectionsProps) {
    const { t } = useTranslation();
    const mailDrafts = useMailDraftsOffered(items);
    return <div className="cowork-home-sections flex flex-col gap-9">
        <FlashLine flash={flash} />
        <CoworkHomeNotices budgetPercent={home?.budget?.percent} />
        {needs}
        <TasksSection list={list} items={items} cards={cards} home={home} testingId={null} onOpen={(id) => onOpenTask(id)} />
        {sharedRows && <Section id="shared" heading={t('cowork_home.shared.heading', 'Shared with you')}>{sharedRows}</Section>}
        {mailDrafts && <Section id="mail-drafts" heading={t('cowork.mail_drafts.heading', 'Mail drafts')}>
            <MailDraftsEntry items={items} onOpenTask={(id) => onOpenTask(id)} />
        </Section>}
        <TeamworkEntry onOpen={() => onOpenPanel({ kind: 'teamwork' })} />
    </div>;
}

interface Surfaces {
    list: ReturnType<typeof useCoworkList>;
    sharedQuery: ReturnType<typeof useSharedWithMe>;
    needsQuery: ReturnType<typeof useCoworkNeedsYou>;
    needs: ReactNode;
    sharedRows: ReactNode;
    waiting: number;
    sharedCount: number;
}

/** What Bee shows when asked for a list: what needs the member, what is shared with them, or that there is nothing yet. */
function surfacesOf({ list, sharedQuery, needsQuery, needs, sharedRows, waiting, sharedCount }: Surfaces, t: TranslateFn) {
    const loading = t('cowork_pages.loading', 'Loading…');
    return {
        emptyTasks: readSurface(list, <p role="status">{t('cowork_home.dialog.no_tasks', 'You have no assignments yet. What would you like me to do?')}</p>, loading),
        attention: readSurface(needsQuery, orEmpty(waiting, needs, t('cowork_panels.settings.digest_none', 'Nothing needs you right now.')), loading),
        shared: readSurface(sharedQuery, orEmpty(sharedCount, sharedRows, t('cowork_home.dialog.no_shared', 'Nobody has shared an assignment with you yet.')), loading),
    };
}

export default function CoworkHome({ guided, listBelow, admin = false, embedded = false, context, returnHome, onAskTask, onOpenTask, onOpenPanel, seed = null }: CoworkHomeProps) {
    const { t } = useTranslation();
    const list = useCoworkList();
    const { items, maxItems, stepTypes } = list.data ?? NO_LIST;
    const home = useCoworkHome().data;
    const keep = !!guided && !embedded;
    const cards = useCoworkNeedCards(items);
    const sharedQuery = useSharedWithMe();
    const needsQuery = useCoworkNeedsYou();
    const shared = sharedQuery.data ?? [];
    const [flash, say] = useFlash();
    const { homeElement, setup, setupActions, created, readyTask, openFromBee, askFromBee } = useHomeSetup({ onOpenTask, onAskTask, keep });
    const needs = <NeedsSection cards={cards} onOpenTask={onOpenTask} onDone={say} />;
    const sharedRows = <CoworkSharedRows items={shared} onOpen={id => onOpenPanel({kind: 'shared', id})} />;
    const destinations = {panel: onOpenPanel, admin, embedded, context, returnHome, sharedItems: shared,
        ...surfacesOf({ list, sharedQuery, needsQuery, needs, sharedRows, waiting: cards.length, sharedCount: shared.length }, t)};
    return (
        <div ref={homeElement} className="cowork-home flex flex-col gap-9" data-testid="cowork-home">
            <CoworkHomeComposer destinations={destinations} guided={guided} openTask={openFromBee} items={items} onAskTask={onAskTask && askFromBee} stepTypes={stepTypes} atLimit={items.length >= maxItems} maxItems={maxItems} seed={seed} keep={keep}
                onTemplates={() => onOpenPanel({ kind: 'templates' })} onCreated={created} setup={setup} setupActions={setupActions} readyTask={readyTask}>
                {keep && <OngoingSetups items={items} except={setup?.id} onOpen={(id) => onOpenTask(id)} />}
                <TasksStrip guided={guided} embedded={embedded} listBelow={listBelow} items={items} cards={cards} home={home} onOpen={(id) => onOpenTask(id)} />
                {!guided && <HomeSections flash={flash} needs={needs} list={list} items={items} cards={cards} home={home}
                    sharedRows={shared.length > 0 ? sharedRows : null} onOpenTask={onOpenTask} onOpenPanel={onOpenPanel} />}
            </CoworkHomeComposer>
        </div>
    );
}
