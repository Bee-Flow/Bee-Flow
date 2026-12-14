import { createContext, useState, type ReactNode } from 'react';
import { ArrowRight, ChevronRight, CircleAlert, CircleUserRound } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { TaskFocus } from '../CoworkNeedFrame';
import type { useWork } from '../workCounts';
import { aboutLastRun } from '../coworkNeedsModel';
import { previewItems, statusesOf, type RecentRow } from './assignmentModel';
import AssignmentRow from './AssignmentRow';
import { AssignmentReadFailure } from './AssignmentSearch';

export const ActivitySlot = createContext<ReactNode>(null);

interface Props {
    work: ReturnType<typeof useWork>;
    outcomes?: Record<string, string>;
    open: (id: string, focus?: TaskFocus) => void;
    showAll: () => void;
}

/** For a single owned assignment, take the member directly to what needs attention. */
function Attention({ work, open, showAll }: Pick<Props, 'work' | 'open' | 'showAll'>) {
    const { t } = useTranslation();
    const { waiting: { total: count }, cards, items } = work;
    const sole = count === 1 && cards.length === 1 ? cards[0] : null;
    const item = sole && items.find(i => i.id === sole.itemId);
    const failed = !!sole && !!item && aboutLastRun(sole);
    const Icon = failed ? CircleAlert : CircleUserRound;
    const review = () => item ? open(item.id, failed ? 'result' : 'review') : showAll();
    return <button type="button" className="cowork-glance-waiting" data-failed={failed || undefined} aria-haspopup={item ? undefined : 'dialog'} onClick={review}>
        <span className="cowork-row-icon"><Icon aria-hidden="true" size={18} /></span>
        <span className="cowork-glance-label">
            {item && <strong>{item.title || t('assignments.untitled', 'Untitled assignment')}</strong>}
            <span>{failed ? t('cowork_task.trace.run_failed', 'This run failed') : t('cowork_guide.waiting', 'Waiting for you ({count})', { count })}</span>
        </span>
        <span aria-hidden="true">{t('cowork_routines.home.review', 'Review')}<ChevronRight size={15} /></span>
    </button>;
}

/** One decision link and the nearest starts. Keep the just-paused row within reach to undo it. */
export default function HomeActivity({ work, outcomes, open, showAll }: Props) {
    const { t } = useTranslation();
    const [recent, setRecent] = useState<RecentRow | null>(null);
    const [flash, setFlash] = useState('');
    const { items, cards, waiting, list } = work;
    if (!items.length && !waiting.total && !list.error) return null;
    const statuses = statusesOf(items, cards, outcomes);
    const shown = previewItems(items, cards, statuses, waiting.total ? 2 : 3, recent);
    return <section className="cowork-glance" aria-labelledby="cowork-glance-title" data-testid="cowork-activity">
        <div className="cowork-glance-header">
            <h2 id="cowork-glance-title">{t('cowork_routines.home.overview', 'At a glance')}</h2>
            <button type="button" onClick={showAll} aria-haspopup="dialog">
                {t('cowork_routines.home.view_all', 'View all')}<ArrowRight size={15} aria-hidden="true" />
            </button>
        </div>
        {list.error && <AssignmentReadFailure stale={!!list.data} retry={list.refetch} />}
        {!!waiting.total && <Attention work={work} open={open} showAll={showAll} />}
        {flash && <p role="status" className="cowork-glance-feedback">{flash}</p>}
        {!!shown.length && <ul className="cowork-glance-rows">{shown.map((item, index) =>
            <AssignmentRow key={item.id} compact item={item} changeWaits={cards.some(c => c.itemId === item.id && c.kind === 'change')} status={statuses.get(item.id) ?? 'scheduled'}
                onOpen={focus => open(item.id, focus)} onDone={message => { setRecent({ id: item.id, index }); setFlash(message); }} />
        )}</ul>}
    </section>;
}
