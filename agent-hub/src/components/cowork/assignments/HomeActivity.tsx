import { createContext, type ReactNode } from 'react';
import { CalendarClock, ChevronRight, CircleCheck, CircleHelp, Activity } from 'lucide-react';
import type { CoworkItem } from '@/api/cowork.types';
import { useTranslation } from '@/hooks/useTranslation';
import { FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { taskStatus } from '../coworkTaskStatus';
import { lastLine, nextLine } from '../coworkTaskRowModel';
import type { useWork } from '../workCounts';
import type { TaskFocus } from '../CoworkNeedFrame';

/** The library owns the drawer. The home input knows when it is quiet enough to show this one link. */
export const ActivitySlot = createContext<ReactNode>(null);

type Work = ReturnType<typeof useWork>;

function highlight({ items, cards }: Work, now: Date) {
    let next: CoworkItem | undefined;
    let last: CoworkItem | undefined;
    for (const item of items) {
        const status = taskStatus(item, cards);
        if (status === 'scheduled' && item.isActive && item.nextRunAt && Date.parse(item.nextRunAt) >= now.getTime()
            && (!next?.nextRunAt || Date.parse(item.nextRunAt) < Date.parse(next.nextRunAt))) next = item;
        if (item.lastStatus === 'success' && item.lastRunAt && Number.isFinite(Date.parse(item.lastRunAt))
            && (!last?.lastRunAt || Date.parse(item.lastRunAt) > Date.parse(last.lastRunAt))) last = item;
    }
    return { next, last };
}

export default function HomeActivity({ work, showAll, open }: {
    work: Work; showAll: () => void; open: (id: string, focus?: TaskFocus) => void;
}) {
    const { t, locale } = useTranslation();
    const now = new Date();
    const { next, last } = highlight(work, now);
    const { waiting, running } = work;
    const link = waiting.total > 0
        ? { icon: CircleHelp, text: t('cowork_guide.waiting', 'Waiting for you ({count})', { count: waiting.total }), go: showAll }
        : running.length > 0
            ? { icon: Activity, text: t('cowork_guide.busy', 'In progress ({count})', { count: running.length }), go: showAll }
            : next
                ? { icon: CalendarClock, text: nextLine(next, 'scheduled', t, locale || 'en', now), title: next.title, go: () => open(next.id) }
                : last && { icon: CircleCheck, text: lastLine(last, t, locale || 'en', now), title: last.title, go: () => open(last.id, 'result') };
    if (!link) return null;
    return (
        <button type="button" className={`mt-3 flex max-w-full items-center gap-2 rounded-[var(--ui-radius-md)] px-3 py-2 text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)] pointer-coarse:min-h-11 ${TEXT_SM} ${FOCUS_RING}`}
            data-testid="cowork-activity" onClick={link.go} aria-haspopup={link.go === showAll ? 'dialog' : undefined}>
            <link.icon aria-hidden className="size-4 shrink-0" />
            <span className="shrink-0 font-medium">{link.text}</span>
            {link.title && <span className="truncate text-[var(--ui-text-muted)]">{link.title}</span>}
            <ChevronRight className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden />
        </button>
    );
}
