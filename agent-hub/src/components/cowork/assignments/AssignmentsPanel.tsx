/**
 * The assignments: what needs the member, their list with its filters, and examples to start from. The drawer behind
 * "Assignments (n)" in the orb view, the page itself under Bee in Advanced (./CoworkLibrary.tsx).
 *
 *   Needs you (n)         under All: what Bee needs from the member, most urgent first (../CoworkNeedCard.tsx); an
 *                         assignment shown there is not repeated in the list
 *   Your assignments      the filters All · On · Paused · Finished · Shared with me, with their counts; a filter is
 *                         about the whole panel
 *   Start from an example a few sentences, one tap from Bee's input filled in
 */
import { useMemo, useState } from 'react';
import { Plus, Repeat } from 'lucide-react';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { FilterChip } from '@/ui/FilterChip';
import { ListRow } from '@/ui/ListRow';
import { Skeleton } from '@/ui/Skeleton';
import { Banner } from '@/ui/Banner';
import { useCoworkHome } from '@/api/coworkHome';
import { useSharedWithMe } from '@/api/coworkShares';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { errorMessage } from '@/utils/caughtError';
import CoworkNeedCard from '../CoworkNeedCard';
import { NeedsOverview, type TaskFocus } from '../CoworkNeedFrame';
import type { NeedCardData } from '../coworkNeedsModel';
import useCoworkList from '../useCoworkList';
import AssignmentRow from './AssignmentRow';
import { filterAssignments, shownAsCard, statusesOf, type AssignmentFilter } from './assignmentModel';
import ApprovalsLine from './ApprovalsLine';
import { APPROVALS_PATH, useWork } from '../workCounts';
import { navigate } from '@/router/history';
import ExampleChips from './ExampleChips';
import { MUTED, PANEL, SECTION_HEAD } from './assignmentUi';
import { Summary } from '@/ui/Summary';

export type LibraryFilter = AssignmentFilter | 'shared';
const NEEDS_SHOWN = 3;

const OWN_FILTERS: readonly AssignmentFilter[] = ['all', 'on', 'paused', 'finished'];

function filterName(filter: LibraryFilter, t: TranslateFn): string {
    switch (filter) {
        case 'on': return t('assignments.filter.on', 'On');
        case 'paused': return t('assignments.filter.paused', 'Paused');
        case 'finished': return t('cowork_home_flow.filter.finished', 'Finished');
        case 'shared': return t('assignments.filter.shared', 'Shared with me');
        default: return t('assignments.filter.all', 'All');
    }
}

/** What needs the member, as cards; the first few, the rest behind one button. */
function NeedsYou({ cards, waiting, onOpenTask, onDone }: {
    cards: readonly NeedCardData[]; waiting: { total: number; otherApprovals: number }; onOpenTask: (id: string, focus?: TaskFocus) => void; onDone: (message: string) => void;
}) {
    const { t } = useTranslation();
    const [all, setAll] = useState(false);
    if (waiting.total === 0) return null;
    const shown = all ? cards : cards.slice(0, NEEDS_SHOWN);
    return (
        <section aria-labelledby="cowork-waiting-heading" className="mb-8 flex flex-col gap-2" data-testid="cowork-waiting">
            <h2 id="cowork-waiting-heading" className={SECTION_HEAD}>{t('cowork_home_flow.needs_heading', 'Needs you ({count})', { count: waiting.total })}</h2>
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

type Work = ReturnType<typeof useWork>;

/** The list under the active filter, with where each assignment stands. */
function useFiltered({ items, cards }: Work) {
    const outcomes = useCoworkHome().data?.outcomes;
    return useMemo(() => {
        const statuses = statusesOf(items, cards, outcomes);
        const asCard = shownAsCard(items, cards, statuses);
        const shown = (filter: AssignmentFilter) => {
            const kept = filterAssignments(items, filter, statuses);
            return filter === 'all' ? kept.filter((item) => !asCard.has(item.id)) : kept;
        };
        const counts = Object.fromEntries(OWN_FILTERS.map((filter) => [filter, filterAssignments(items, filter, statuses).length])) as Record<AssignmentFilter, number>;
        return { statuses, outcomes, shown, counts };
    }, [items, cards, outcomes]);
}

function Assignments({ filter, work, list, wide, onOpenTask, onNew, onDone }: {
    onDone: (message: string) => void;
    filter: AssignmentFilter; wide: boolean; work: Work; list: ReturnType<typeof useFiltered>; onOpenTask: (id: string, focus?: TaskFocus) => void; onNew: () => void;
}) {
    const { t } = useTranslation();
    const read = useCoworkList();
    const shown = list.shown(filter);
    // The tasks with a change of their owner's that waits for review (the change card under Needs you).
    const changes = new Set(work.cards.filter((c) => c.kind === 'change').map((c) => c.itemId));
    if (read.error) return <Banner tone="danger" message={errorMessage(read.error) ?? t('assignments.load_failed', 'Your assignments could not be loaded.')} />;
    if (read.isPending) return <Skeleton count={3} />;
    if (work.items.length === 0) {
        return <EmptyState icon={Repeat} message={t('assignments.empty.message', 'Bee can do recurring work for you: on a schedule, or when something happens.')}
            example={t('assignments.empty.example', 'For example: every Monday, summarise last week’s meetings and send it to me.')}
            action={<Button variant="primary" icon={Plus} onClick={onNew}>{t('assignments.new.title', 'New assignment')}</Button>} />;
    }
    if (shown.length === 0) {
        return <p className={MUTED}>{filter === 'all' ? t('cowork_home_flow.list.all_above', 'All your assignments are above.') : t('assignments.filter.none', 'No assignments match this filter.')}</p>;
    }
    return (
        <ul className="m-0 list-none p-0" data-testid="cowork-assignments">
            {shown.map((item) => <AssignmentRow onDone={onDone} key={item.id} item={item} status={list.statuses.get(item.id) ?? 'scheduled'} outcome={list.outcomes?.[item.id]} changeWaits={changes.has(item.id)} showLast={wide} onOpen={(focus) => onOpenTask(item.id, focus)} />)}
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
            <Summary><h2 id="cowork-examples-heading" className={`${SECTION_HEAD} inline`}>{t('assignments.examples.heading', 'Start from an example')}</h2></Summary>
            <div className="mt-2"><ExampleChips onPick={onPick} /></div>
        </details>
    );
}

export interface AssignmentsPanelProps {
    filter: LibraryFilter;
    onFilter: (filter: LibraryFilter) => void;
    onOpenTask: (id: string, focus?: TaskFocus) => void;
    onOpenShared: (id: string) => void;
    onAskBee: (sentence?: string) => void;
    onNew: () => void;
    /** There is room for a longer line per assignment (the page itself, not the drawer). */
    wide?: boolean;
}

export default function AssignmentsPanel({ filter, onFilter, onOpenTask, onOpenShared, onAskBee, onNew, wide = false }: AssignmentsPanelProps) {
    const { t } = useTranslation();
    const [flash, setFlash] = useState('');
    const work = useWork();
    const list = useFiltered(work);
    const shared = useSharedWithMe().data?.length;
    const chip = (id: LibraryFilter, count: number | undefined) => (
        <FilterChip key={id} label={filterName(id, t)} count={count} selected={filter === id} onChange={() => onFilter(id)} />
    );
    const some = work.items.length > 0;
    return (
        <div className="flex flex-col" data-testid="cowork-assignments-panel">
            <div role="group" aria-label={t('cowork_home_flow.filter.label', 'Show')} className="mb-4 flex flex-wrap items-center gap-2">
                {OWN_FILTERS.map((id) => chip(id, list.counts[id]))}
                {chip('shared', shared)}
            </div>
            {flash && <p role="status" className={`mb-4 ${MUTED}`} data-testid="cowork-flash">{flash}</p>}
            {filter === 'all' && <NeedsYou cards={work.cards} waiting={work.waiting} onOpenTask={onOpenTask} onDone={setFlash} />}
            <section aria-labelledby="cowork-assignments-heading" className="mb-8 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 id="cowork-assignments-heading" className={SECTION_HEAD}>{filter === 'shared' ? filterName('shared', t) : t('assignments.mine.heading', 'Your assignments')}</h3>
                    {some && <Button size="sm" variant="secondary" icon={Plus} onClick={onNew}>{t('assignments.new.title', 'New assignment')}</Button>}
                </div>
                {filter === 'shared' ? <SharedRows onOpen={onOpenShared} /> : <Assignments onDone={setFlash} filter={filter} work={work} list={list} wide={wide} onOpenTask={onOpenTask} onNew={onNew} />}
            </section>
            <Examples onPick={(sentence) => onAskBee(sentence)} />
        </div>
    );
}
