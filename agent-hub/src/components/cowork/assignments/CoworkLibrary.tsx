/**
 * Cowork (proposal 5.4): Bee in the middle of an almost empty page, and the assignments one tap away.
 *
 *   Bee                   the orb with "Ask Bee" (`bee`, ../CoworkHome.tsx), centred; describing new work is telling Bee
 *   under the orb         one quiet status line ("1 waiting for you · 3 assignments") that opens the panel
 *   under the input       three quiet links: Options (model, automation step), Set it up yourself, Examples
 *   header                "Assignments (n)" (a dot when something waits) opens the panel; the "More" menu holds
 *                         Set it up yourself, Templates, Teamwork, Preferences, Default view, Approvals, admin rules
 *
 * The panel (a drawer on the right) holds what used to stand under Bee:
 *   Waiting for you (n)   what Bee needs from the member, most urgent first: approve, answer, check (../CoworkNeedCard.tsx)
 *   Your assignments      the filters All · On · Paused · Needs attention · Shared with me, one row per assignment
 *   Start from an example a few sentences, one tap from Bee's input filled in
 *
 * "Set it up yourself" is the three-step form (./NewAssignment.tsx).
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Plus, Repeat } from 'lucide-react';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import { Drawer } from '@/ui/Drawer';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { FilterChip } from '@/ui/FilterChip';
import { ListRow } from '@/ui/ListRow';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import { Skeleton } from '@/ui/Skeleton';
import { Banner } from '@/ui/Banner';
import { useCoworkHome } from '@/api/coworkHome';
import { useSharedWithMe } from '@/api/coworkShares';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { errorMessage } from '@/utils/caughtError';
import type { CoworkItem } from '@/api/cowork.types';
import CoworkHomeNotices from '../CoworkHomeNotices';
import CoworkNeedCard from '../CoworkNeedCard';
import { NeedsOverview, type TaskFocus } from '../CoworkNeedFrame';
import type { NeedCardData } from '../coworkNeedsModel';
import { pageName, type CoworkSheetPanel } from '../coworkSheetPanels';
import useCoworkList from '../useCoworkList';
import useCoworkNeedCards from '../useCoworkNeedCards';
import AssignmentRow from './AssignmentRow';
import { filterAssignments, statusesOf, type AssignmentFilter } from './assignmentModel';
import ApprovalsLine from './ApprovalsLine';
import { APPROVALS_PATH, useWork } from '../workCounts';
import { navigate } from '@/router/history';
import ExampleChips from './ExampleChips';
import QuietLink from './QuietLink';
import { MUTED, PANEL, SECTION_HEAD } from './assignmentUi';

type LibraryFilter = AssignmentFilter | 'shared';
const NO_ITEMS: CoworkItem[] = [];
const NEEDS_SHOWN = 3;

function filterLabels(t: TranslateFn): Array<[LibraryFilter, string]> {
    return [
        ['all', t('assignments.filter.all', 'All')],
        ['on', t('assignments.filter.on', 'On')],
        ['paused', t('assignments.filter.paused', 'Paused')],
        ['attention', t('assignments.filter.attention', 'Needs attention')],
        ['shared', t('assignments.filter.shared', 'Shared with me')],
    ];
}

function WaitingForYou({ cards, waiting, onOpenTask, onDone }: {
    cards: readonly NeedCardData[]; waiting: { total: number; otherApprovals: number }; onOpenTask: (id: string, focus?: TaskFocus) => void; onDone: (message: string) => void;
}) {
    const { t } = useTranslation();
    const [all, setAll] = useState(false);
    if (waiting.total === 0) return null;
    const shown = all ? cards : cards.slice(0, NEEDS_SHOWN);
    return (
        <section aria-labelledby="cowork-waiting-heading" className="mb-8 flex flex-col gap-2" data-testid="cowork-waiting">
            <h2 id="cowork-waiting-heading" className={SECTION_HEAD}>{t('assignments.waiting.heading', 'Waiting for you ({count})', { count: waiting.total })}</h2>
            <div className={`${PANEL} divide-y divide-[var(--ui-border)] overflow-hidden`}>
                {waiting.otherApprovals > 0 && <ApprovalsLine count={waiting.otherApprovals} onOpen={() => navigate(APPROVALS_PATH)} />}
                <NeedsOverview.Provider value>{shown.map((need) => <CoworkNeedCard key={need.key} need={need} onOpenTask={onOpenTask} onDone={onDone} />)}</NeedsOverview.Provider>
            </div>
            {cards.length > NEEDS_SHOWN && (
                <Button variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                    {all ? t('assignments.waiting.fewer', 'Show fewer') : t('assignments.waiting.more', 'Show {count} more', { count: cards.length - NEEDS_SHOWN })}
                </Button>
            )}
        </section>
    );
}

function SharedRows({ onOpen }: { onOpen: (id: string) => void }) {
    const { t } = useTranslation();
    const shared = useSharedWithMe();
    if (shared.isPending) return <Skeleton count={2} />;
    const items = shared.data ?? [];
    if (items.length === 0) return <p className={MUTED}>{t('assignments.shared.empty', 'Nobody has shared an assignment with you yet.')}</p>;
    return (
        <ul className="m-0 list-none p-0" data-testid="cowork-shared">
            {items.map((item) => (
                <li key={item.id}>
                    <ListRow icon={Repeat} title={item.title || t('assignments.untitled', 'Untitled assignment')} onOpen={() => onOpen(item.id)}
                        meta={item.role === 'approver'
                            ? t('assignments.shared.decides', 'From {owner} · you approve its messages', { owner: item.ownerName })
                            : t('assignments.shared.sees', 'From {owner} · you can see it', { owner: item.ownerName })} />
                </li>
            ))}
        </ul>
    );
}

function Assignments({ filter, onOpenTask, onNew }: { filter: AssignmentFilter; onOpenTask: (id: string) => void; onNew: () => void }) {
    const { t } = useTranslation();
    const list = useCoworkList();
    const items = list.data?.items ?? NO_ITEMS;
    const cards = useCoworkNeedCards(items);
    const outcomes = useCoworkHome().data?.outcomes;
    const statuses = useMemo(() => statusesOf(items, cards, outcomes), [items, cards, outcomes]);
    const shown = filterAssignments(items, filter, statuses);
    if (list.error) return <Banner tone="danger" message={errorMessage(list.error) ?? t('assignments.load_failed', 'Your assignments could not be loaded.')} />;
    if (list.isPending) return <Skeleton count={3} />;
    if (items.length === 0) {
        return <EmptyState icon={Repeat} message={t('assignments.empty.message', 'Bee can do recurring work for you: on a schedule, or when something happens.')}
            example={t('assignments.empty.example', 'For example: every Monday, summarise last week’s meetings and send it to me.')}
            action={<Button variant="primary" icon={Plus} onClick={onNew}>{t('assignments.new.title', 'New assignment')}</Button>} />;
    }
    if (shown.length === 0) return <p className={MUTED}>{t('assignments.filter.none', 'No assignments match this filter.')}</p>;
    return (
        <ul className="m-0 list-none p-0" data-testid="cowork-assignments">
            {shown.map((item) => <AssignmentRow key={item.id} item={item} status={statuses.get(item.id) ?? 'scheduled'} outcome={outcomes?.[item.id]} onOpen={() => onOpenTask(item.id)} />)}
        </ul>
    );
}

/** "Start from an example": open when there are no assignments yet, folded away once there are. */
function Examples({ onPick }: { onPick: (sentence: string) => void }) {
    const { t } = useTranslation();
    const list = useCoworkList();
    const some = (list.data?.items.length ?? 0) > 0;
    return (
        <details key={some ? 'folded' : 'open'} open={!some} className="flex flex-col gap-2" data-testid="cowork-examples">
            <summary className="cursor-pointer"><h2 id="cowork-examples-heading" className={`${SECTION_HEAD} inline`}>{t('assignments.examples.heading', 'Start from an example')}</h2></summary>
            <div className="mt-2"><ExampleChips onPick={onPick} /></div>
        </details>
    );
}

/** What the library hands Bee to show: the status line under the orb and the quiet links under the input. */
export interface HeroSlots { status: ReactNode; links: ReactNode }

export interface CoworkLibraryProps {
    admin: boolean;
    /** Bee: the orb with "Ask Bee", in the middle of the page; it places the status line and the quiet links in its slots. */
    bee: (slots: HeroSlots) => ReactNode;
    onOpenTask: (id: string, focus?: TaskFocus) => void;
    onOpenPanel: (panel: CoworkSheetPanel) => void;
    /** "New assignment": Bee's input takes the focus, with a sentence to start from (an example). */
    onAskBee: (sentence?: string) => void;
    /** "Set it up yourself": the three-step form. */
    onSetUp: () => void;
    /** Choose again how Cowork opens: with the orb, chat only, or advanced. */
    onChooseView: () => void;
}

function StatusLine({ waiting, total, onOpen }: { waiting: number; total: number; onOpen: () => void }) {
    const { t } = useTranslation();
    if (waiting === 0 && total === 0) return null;
    const count = total === 1 ? t('assignments.status.one', '1 assignment') : t('assignments.status.many', '{count} assignments', { count: total });
    const parts = [waiting > 0 ? t('assignments.status.waiting', '{count} waiting for you', { count: waiting }) : '', total > 0 ? count : ''].filter(Boolean);
    return <QuietLink className="self-center" onClick={onOpen} data-testid="cowork-status">{parts.join(' · ')}</QuietLink>;
}

/** "Examples": a small popover with the example sentences; one fills Bee's input. */
function ExamplesLink({ onPick }: { onPick: (sentence: string) => void }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const anchor = useRef<HTMLButtonElement | null>(null);
    return (
        <>
            <QuietLink ref={anchor} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((was) => !was)} data-testid="cowork-examples-link">{t('assignments.examples.link', 'Examples')}</QuietLink>
            <AnchoredMenu open={open} onClose={() => setOpen(false)} anchorRef={anchor} align="left" minWidth={260} role="dialog" aria-label={t('assignments.examples.heading', 'Start from an example')}
                className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3 shadow-[var(--ui-shadow-float)]">
                <ExampleChips onPick={(sentence) => { setOpen(false); onPick(sentence); }} />
            </AnchoredMenu>
        </>
    );
}

/** The assignments panel: the filters, what waits, the list and the examples. */
function AssignmentsPanel({ onOpenTask, onOpenShared, onAskBee, onNew }: {
    onOpenTask: (id: string, focus?: TaskFocus) => void; onOpenShared: (id: string) => void; onAskBee: (sentence?: string) => void; onNew: () => void;
}) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState<LibraryFilter>('all');
    const [flash, setFlash] = useState('');
    const { cards, waiting } = useWork();
    const toolbar = filterLabels(t).map(([id, label]) => <FilterChip key={id} label={label} selected={filter === id} onChange={() => setFilter(id)} />);
    return (
        <div className="flex flex-col" data-testid="cowork-assignments-panel">
            <div className="mb-4 flex flex-wrap items-center gap-2">{toolbar}</div>
            {flash && <p role="status" className={`mb-4 ${MUTED}`} data-testid="cowork-flash">{flash}</p>}
            <WaitingForYou cards={cards} waiting={waiting} onOpenTask={onOpenTask} onDone={setFlash} />
            <section aria-labelledby="cowork-assignments-heading" className="mb-8 flex flex-col gap-2">
                <h3 id="cowork-assignments-heading" className={SECTION_HEAD}>{filter === 'shared' ? t('assignments.filter.shared', 'Shared with me') : t('assignments.mine.heading', 'Your assignments')}</h3>
                {filter === 'shared' ? <SharedRows onOpen={onOpenShared} /> : <Assignments filter={filter} onOpenTask={onOpenTask} onNew={onNew} />}
            </section>
            <Examples onPick={(sentence) => onAskBee(sentence)} />
        </div>
    );
}

export default function CoworkLibrary({ admin, bee, onOpenTask, onOpenPanel, onAskBee, onSetUp, onChooseView }: CoworkLibraryProps) {
    const { t } = useTranslation();
    const [panelOpen, setPanelOpen] = useState(false);
    const { items, waiting, hasApprovals } = useWork();
    const home = useCoworkHome().data;
    const setUp = t('assignments.new.yourself', 'Set it up yourself');
    // Whatever the panel opens (an assignment, a shared one, Bee's input) leaves the panel behind.
    const leave = <A extends unknown[]>(go: (...args: A) => void) => (...args: A) => { setPanelOpen(false); go(...args); };
    const more = [
        { id: 'set-up', label: setUp, onSelect: onSetUp },
        { id: 'templates', label: pageName('templates', t), onSelect: () => onOpenPanel({ kind: 'templates' }) },
        { id: 'teamwork', label: pageName('teamwork', t), onSelect: () => onOpenPanel({ kind: 'teamwork' }) },
        { id: 'preferences', label: pageName('settings', t), onSelect: () => onOpenPanel({ kind: 'settings' }) },
        { id: 'view', label: t('cowork_home.intro.view', 'Default view'), onSelect: onChooseView },
        // The approvals this person is part of, decided ones too: what waits is a line under "Waiting for you".
        ...(hasApprovals ? [{ id: 'approvals', label: waiting.otherApprovals > 0 ? t('assignments.approvals.more_count', 'Approvals ({count})', { count: waiting.otherApprovals }) : t('sidebar.approvals', 'Approvals'), onSelect: () => navigate(APPROVALS_PATH) }] : []),
        ...(admin ? [{ id: 'org', label: pageName('org', t), onSelect: () => onOpenPanel({ kind: 'org' }) }] : []),
    ];
    const assignments = t('assignments.panel.title', 'Assignments');
    const opener = (
        <Button variant="secondary" onClick={() => setPanelOpen(true)} aria-haspopup="dialog" data-testid="cowork-assignments-button">
            {`${assignments} (${items.length})`}
            {waiting.total > 0 && <span className="ml-1 inline-block size-2 rounded-full bg-[var(--ui-accent,var(--ui-text))]" role="img" aria-label={t('assignments.panel.waiting_dot', 'Something is waiting for you')} data-testid="cowork-waiting-dot" />}
        </Button>
    );
    const header = <PageHeader title={t('sidebar.cowork', 'Cowork')} secondary={opener} more={<Menu items={more} />}
        titleHint={t('assignments.description_plain', 'An assignment is a job you give Bee once and Bee then does for you: on a schedule, or when something happens.')} />;
    const slots: HeroSlots = {
        status: <StatusLine waiting={waiting.total} total={items.length} onOpen={() => setPanelOpen(true)} />,
        links: <>
            <QuietLink onClick={onSetUp} data-testid="cowork-set-up-yourself">{setUp}</QuietLink>
            <ExamplesLink onPick={(sentence) => onAskBee(sentence)} />
        </>,
    };
    return (
        <LibraryPage header={header}>
            <section aria-label={t('assignments.ask_bee', 'Ask Bee')} className="cowork-hero" data-testid="cowork-bee" data-tour="cowork-composer">
                {bee(slots)}
            </section>
            <div className="mb-6 flex flex-col gap-2 empty:hidden"><CoworkHomeNotices budgetPercent={home?.budget?.percent} /></div>
            <Drawer open={panelOpen} onClose={() => setPanelOpen(false)} title={assignments} size="wide">
                <AssignmentsPanel onOpenTask={leave(onOpenTask)} onOpenShared={leave((id: string) => onOpenPanel({ kind: 'shared', id }))} onAskBee={leave(onAskBee)} onNew={() => { setPanelOpen(false); onAskBee(); }} />
            </Drawer>
        </LibraryPage>
    );
}
