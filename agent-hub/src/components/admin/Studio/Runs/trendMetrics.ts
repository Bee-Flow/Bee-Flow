import type { AutomationTrend, TrendPeriod, TrendWindow } from '@/api/queries/automation/trends';

const DAY = 86_400_000;
const dateOnly = (time: number) => new Date(time).toISOString().slice(0, 10);

export function recentDays(days: number, now = Date.now()) {
    return { from: dateOnly(now - (days - 1) * DAY), through: dateOnly(now) };
}

export function validWindow({ from, through }: TrendWindow, now = Date.now()) {
    const span = Date.parse(through) - Date.parse(from);
    return span >= 0 && span < 90 * DAY && Date.parse(through) <= now;
}

export function previousEnd(from: string) {
    return dateOnly(Date.parse(from) - DAY);
}

export function failureRate(period: Pick<TrendPeriod, 'completed' | 'failed'> | null) {
    return period?.completed ? period.failed / period.completed : null;
}

export function totals(rows: AutomationTrend[], period: 'current' | 'previous') {
    const sum = { total: 0, completed: 0, failed: 0, timed: 0, duration: 0, waiting: 0 };
    for (const row of rows) {
        const p = row[period];
        if (!p) continue;
        sum.total += p.total;
        sum.completed += p.completed;
        sum.failed += p.failed;
        sum.waiting += p.waitingForPeople;
        if (p.averageMs != null) {
            sum.timed += p.timed;
            sum.duration += p.averageMs * p.timed;
        }
    }
    return { ...sum, rate: failureRate(sum), average: sum.timed ? Math.round(sum.duration / sum.timed) : null };
}

export function queueAgeMs(at: string, oldest: string | null) {
    return oldest ? Math.max(Date.parse(at) - Date.parse(oldest), 0) : null;
}

const durationChange = ({ current, previous }: AutomationTrend) =>
    current?.averageMs != null && previous?.averageMs != null ? current.averageMs - previous.averageMs : -Infinity;

const order = {
    volume: (row: AutomationTrend) => row.current?.total ?? 0,
    failure: (row: AutomationTrend) => failureRate(row.current) ?? -1,
    slower: durationChange,
    queue: (row: AutomationTrend) => row.oldestQueuedAt ? -Date.parse(row.oldestQueuedAt) : -Infinity,
};

export type TrendsOrder = keyof typeof order;

export function orderedRows(rows: AutomationTrend[], sort: TrendsOrder) {
    const rank = order[sort];
    return [...rows].sort((a, b) => rank(b) - rank(a) || a.title.localeCompare(b.title));
}
