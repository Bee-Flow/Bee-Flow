import type { Completion, OperationProps, Text, Tone } from './shared';
import { addDays, dayNumber } from './shared';

export interface WorkItem {
    id: string;
    title: string;
    detail?: string;
    description?: string;
    status?: string;
    assignee?: string;
    due?: string;
    priority?: string;
    tone?: Tone;
    done?: boolean;
}
export interface WorkQueueProps extends OperationProps {
    items: readonly WorkItem[];
    today?: string;
    timeZone?: string;
    initialFilter?: QueueFilter;
    actionLabel?: string;
    onOpen?: (id: string) => void;
    onAction?: (id: string) => Completion;
}
export type QueueFilter = 'all' | 'open' | 'late' | 'today' | 'upcoming' | 'done';
export type Order = 'title' | 'status' | 'assignee' | 'due' | 'priority';

export function whenDue(item: WorkItem, today: string): QueueFilter {
    if (item.done) return 'done';
    if (!item.due || dayNumber(item.due) === null) return 'open';
    if (item.due === today) return 'today';
    if (item.due < today) return 'late';
    return item.due <= addDays(today, 7) ? 'upcoming' : 'open';
}

function matches(item: WorkItem, term: string) {
    return !term || [item.title, item.detail, item.assignee, item.status, item.priority, item.due, item.description]
        .some(value => value && value.toLocaleLowerCase().includes(term));
}

export function workList(items: readonly WorkItem[], today: string, search: string, filter: QueueFilter, { sort, reverse }: { sort: Order; reverse: boolean }) {
    const term = search.trim().toLocaleLowerCase();
    const counts = { all: 0, open: 0, done: 0, late: 0, today: 0, upcoming: 0 };
    const rows = [];
    for (const item of items) {
        if (!matches(item, term)) continue;
        const when = whenDue(item, today);
        counts.all++;
        if (when !== 'done') counts.open++;
        if (when !== 'open') counts[when]++;
        if (filter === 'all' || filter === when || (filter === 'open' && when !== 'done')) rows.push({ item, when });
    }
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    rows.sort((a, b) => {
        const first = a.item[sort], second = b.item[sort];
        if (!first || !second) return Number(!first) - Number(!second);
        return (reverse ? -1 : 1) * collator.compare(first, second);
    });
    return { rows, counts };
}

export function filterLabels(t: Text): [QueueFilter, string][] {
    return [
        ['open', t('studio_operations.open', 'Open')], ['late', t('studio_operations.late', 'Overdue')],
        ['today', t('studio_operations.today', 'Today')], ['upcoming', t('studio_operations.upcoming', 'Next 7 days')],
        ['done', t('studio_operations.done', 'Completed')], ['all', t('studio_operations.all', 'All')],
    ];
}
