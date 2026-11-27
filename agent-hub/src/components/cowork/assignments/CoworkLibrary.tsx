/**
 * Cowork (proposal 5.4): one Library page with one primary button, "New assignment".
 *
 *   Waiting for you (n)   what Bee needs from the member, most urgent first: approve, answer, check (../CoworkNeedCard.tsx)
 *   Your assignments      the filters All · On · Paused · Needs attention · Shared with me, one row per assignment
 *   Start from an example a few sentences, one tap from a filled-in "New assignment"
 *
 * Preferences, templates, Teamwork and the admin rules are pages of their own, in the "More" menu. No orb, no second
 * input: describing new work is the "New assignment" page.
 */
import { useCallback, useMemo, useState } from 'react';
import { Plus, Repeat } from 'lucide-react';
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

export interface CoworkLibraryProps {
    admin: boolean;
    onOpenTask: (id: string, focus?: TaskFocus) => void;
    onOpenPanel: (panel: CoworkSheetPanel) => void;
    /** "New assignment", with a sentence to start from (an example). */
    onNew: (sentence?: string) => void;
}

export default function CoworkLibrary({ admin, onOpenTask, onOpenPanel, onNew }: CoworkLibraryProps) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState<LibraryFilter>('all');
    const [flash, setFlash] = useState('');
    const { cards, waiting, hasApprovals } = useWork();
    const home = useCoworkHome().data;
    const newOne = useCallback(() => onNew(), [onNew]);
    const more = [
        { id: 'templates', label: pageName('templates', t), onSelect: () => onOpenPanel({ kind: 'templates' }) },
        { id: 'teamwork', label: pageName('teamwork', t), onSelect: () => onOpenPanel({ kind: 'teamwork' }) },
        { id: 'preferences', label: pageName('settings', t), onSelect: () => onOpenPanel({ kind: 'settings' }) },
        // The approvals this person is part of, decided ones too: what waits is a line under "Waiting for you".
        ...(hasApprovals ? [{ id: 'approvals', label: t('sidebar.approvals', 'Approvals'), onSelect: () => navigate(APPROVALS_PATH) }] : []),
        ...(admin ? [{ id: 'org', label: pageName('org', t), onSelect: () => onOpenPanel({ kind: 'org' }) }] : []),
    ];
    const header = <PageHeader title={t('sidebar.cowork', 'Cowork')}
        primary={<Button variant="primary" icon={Plus} onClick={newOne} data-testid="cowork-new-assignment">{t('assignments.new.title', 'New assignment')}</Button>}
        more={<Menu items={more} />} />;
    const toolbar = filterLabels(t).map(([id, label]) => <FilterChip key={id} label={label} selected={filter === id} onChange={() => setFilter(id)} />);
    return (
        <LibraryPage header={header} toolbar={toolbar} description={t('assignments.description', 'Bee does work for you: on a schedule, or when something happens.')}>
            {flash && <p role="status" className={`mb-4 ${MUTED}`} data-testid="cowork-flash">{flash}</p>}
            <div className="mb-6 flex flex-col gap-2 empty:hidden"><CoworkHomeNotices budgetPercent={home?.budget?.percent} /></div>
            <WaitingForYou cards={cards} waiting={waiting} onOpenTask={onOpenTask} onDone={setFlash} />
            <section aria-labelledby="cowork-assignments-heading" className="mb-8 flex flex-col gap-2">
                <h2 id="cowork-assignments-heading" className={SECTION_HEAD}>{filter === 'shared' ? t('assignments.filter.shared', 'Shared with me') : t('assignments.mine.heading', 'Your assignments')}</h2>
                {filter === 'shared' ? <SharedRows onOpen={(id) => onOpenPanel({ kind: 'shared', id })} /> : <Assignments filter={filter} onOpenTask={onOpenTask} onNew={newOne} />}
            </section>
            <section aria-labelledby="cowork-examples-heading" className="flex flex-col gap-2">
                <h2 id="cowork-examples-heading" className={SECTION_HEAD}>{t('assignments.examples.heading', 'Start from an example')}</h2>
                <ExampleChips onPick={(sentence) => onNew(sentence)} />
            </section>
        </LibraryPage>
    );
}
