import { RefreshCw, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { useRunTrends, type AutomationTrend, type Trends, type TrendWindow } from '@/api/queries/automation/trends';
import { useTranslation } from '@/hooks/useTranslation';
import { formatDuration } from '../AutomationsStudio/historyUtils';
import type { RunScope } from '../Executions/runScope';
import { failureRate, orderedRows, previousEnd, queueAgeMs, recentDays, totals, validWindow, type TrendsOrder } from './trendMetrics';

const CONTROL = 'rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]';
const BUTTON = CONTROL + ' hover:bg-[var(--bg-tertiary)] disabled:opacity-50';
const CELL = 'px-3 py-3 align-top text-right tabular-nums';
const SUB = 'text-xs text-[var(--text-secondary)] font-normal';
type OpenEditor = ((id: string) => void) | null;

function time(ms: number | null | undefined) {
    if (ms == null) return '—';
    if (ms >= 86_400_000) return `${Math.floor(ms / 86_400_000)}d ${Math.floor(ms / 3_600_000) % 24}h`;
    if (ms >= 3_600_000) return `${Math.floor(ms / 3_600_000)}h ${Math.floor(ms / 60_000) % 60}m`;
    return formatDuration(ms) || '—';
}

function rate(value: number | null, locale: string) {
    return value == null ? '—' : value.toLocaleString(locale || undefined, { style: 'percent', maximumFractionDigits: 1 });
}

function Pair({ value, previous, worse }: { value: string | number; previous: string | number; worse?: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-col gap-1">
            <span className={worse ? 'font-semibold text-[var(--warning-ink)]' : 'font-semibold'}>{value}</span>
            <span className={SUB}>{t('automation_trends.was', 'Previously {value}', { value: previous })}</span>
        </div>
    );
}

function Metrics({ data }: { data: Trends }) {
    const { t, locale } = useTranslation();
    const current = totals(data.rows, 'current');
    const before = totals(data.rows, 'previous');
    const metrics = [
        [t('automation_trends.started', 'Runs started'), current.total, before.total],
        [t('automation_trends.failure_rate', 'Failure rate'), rate(current.rate, locale), rate(before.rate, locale)],
        [t('automation_trends.duration', 'Average processing time'), time(current.average), time(before.average)],
        [t('automation_trends.waiting', 'Waiting for people'), current.waiting, before.waiting],
    ] as const;
    return (
        <dl className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            {metrics.map(([name, value, previous]) => (
                <div key={name} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                    <dt className="text-sm text-[var(--text-secondary)]">{name}</dt>
                    <dd className="mt-1 text-xl tabular-nums"><Pair value={value} previous={previous} /></dd>
                </div>
            ))}
        </dl>
    );
}

function increased(a: number | null | undefined, b: number | null | undefined) {
    return a != null && b != null && a > b;
}

function FailureCell({ current, previous }: AutomationTrend) {
    const { t, locale } = useTranslation();
    const failure = failureRate(current);
    const before = failureRate(previous);
    return (
        <td className={CELL}>
            <Pair value={rate(failure, locale)} previous={rate(before, locale)} worse={increased(failure, before)} />
            {!!current?.completed && <div className={SUB}>{t('automation_trends.failed_count', '{failed} of {total} failed', { failed: current.failed, total: current.completed })}</div>}
            {!!current?.partial && <div className={SUB}>{t('automation_trends.partial', '{count} partial', { count: current.partial })}</div>}
        </td>
    );
}

function WaitingCells({ row, at }: { row: AutomationTrend; at: string }) {
    const { t } = useTranslation();
    const { current } = row;
    return (
        <>
            <td className={CELL}>
                {current?.waitingForPeople ?? 0}
                {!!current?.waitingForEvent && <div className={SUB}>{t('automation_trends.events', '{count} waiting for an event', { count: current.waitingForEvent })}</div>}
            </td>
            <td className={CELL}>
                {row.queued}
                {!!row.queued && <div className={SUB}>{t('automation_trends.oldest', 'Oldest {time}', { time: time(queueAgeMs(at, row.oldestQueuedAt)) })}</div>}
            </td>
        </>
    );
}

function ProcessingCell({ current, previous }: AutomationTrend) {
    const { t } = useTranslation();
    return (
        <td className={CELL}>
            <Pair value={time(current?.averageMs)} previous={time(previous?.averageMs)} worse={increased(current?.averageMs, previous?.averageMs)} />
            {current?.averageElapsedMs != null && <div className={SUB}>
                {t('automation_trends.elapsed_value', 'Average total time: {time}', { time: time(current.averageElapsedMs) })}
            </div>}
        </td>
    );
}

function TrendRow({ row, at, open }: { row: AutomationTrend; at: string; open: OpenEditor }) {
    const { current, previous, title, automationId } = row;
    return (
        <tr className="border-t border-[var(--border-subtle)] hover:bg-[var(--bg-secondary)]">
            <th scope="row" className="max-w-60 px-3 py-3 align-top text-left break-words font-medium">
                {open && row.kind === 'automation'
                    ? <button type="button" className="text-left hover:underline text-[var(--accent-primary)]" onClick={() => open(automationId)}>{title}</button>
                    : title}
            </th>
            <td className={CELL}><Pair value={current?.total ?? 0} previous={previous?.total ?? 0} /></td>
            <FailureCell {...row} />
            <ProcessingCell {...row} />
            <td className={CELL}><Pair value={time(current?.queueP95Ms)} previous={time(previous?.queueP95Ms)} /></td>
            <WaitingCells row={row} at={at} />
            <td className="max-w-48 px-3 py-3 align-top text-left break-all">
                {current?.failureStepId ? <><code>{current.failureStepId}</code> × {current.failureStepCount}</> : '—'}
            </td>
        </tr>
    );
}

function Comparison({ data, open }: { data: Trends; open: OpenEditor }) {
    const { t } = useTranslation();
    const [order, setOrder] = useState<TrendsOrder>('volume');
    const columns = [
        t('automation_trends.name', 'Automation'), t('automation_trends.started', 'Runs started'),
        t('automation_trends.failure_rate', 'Failure rate'), t('automation_trends.duration', 'Average processing time'),
        t('automation_trends.queue_p95', 'Queue wait (p95)'), t('automation_trends.waiting', 'Waiting for people'),
        t('automation_trends.queue_now', 'Queued now'), t('automation_trends.step', 'Most frequent failed step'),
    ];
    if (!data.rows.length) return <p className={SUB}>{t('automation_trends.empty', 'No runs in either period and no queued runs.')}</p>;
    return (
        <>
            <Metrics data={data} />
            <div className="flex flex-wrap gap-3 items-center justify-between">
                <p className={SUB}>
                    {t('automation_trends.compare', 'Compared with {from} through {through} (UTC).', { from: data.previousFrom, through: previousEnd(data.from) })}
                </p>
                <label className="flex items-center gap-2 text-sm">
                    {t('automation_trends.order', 'Order by')}
                    <select className={CONTROL} value={order} onChange={e => setOrder(e.target.value as TrendsOrder)}>
                        <option value="volume">{t('automation_trends.most_runs', 'Most runs')}</option>
                        <option value="failure">{t('automation_trends.highest_rate', 'Highest failure rate')}</option>
                        <option value="slower">{t('automation_trends.slower', 'Largest increase in duration')}</option>
                        <option value="queue">{t('automation_trends.oldest_queue', 'Longest queue wait')}</option>
                    </select>
                </label>
            </div>
            <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)]">
                <table className="w-full min-w-[980px] text-sm">
                    <caption className="sr-only">{t('automation_trends.heading', 'Automation trends')}</caption>
                    <thead className="bg-[var(--bg-secondary)]">
                        <tr>{columns.map((name, i) => <th key={name} scope="col" className={`px-3 py-2 text-xs font-medium ${i === 0 || i === columns.length - 1 ? 'text-left' : 'text-right'}`}>{name}</th>)}</tr>
                    </thead>
                    <tbody>{orderedRows(data.rows, order).map(row => <TrendRow key={row.automationId} row={row} open={open} at={data.asOf} />)}</tbody>
                </table>
            </div>
            <p className={SUB}>
                {t('automation_trends.method', 'Days use UTC. Failure rates count failed runs among finished runs, including partial results. Processing time adds the time each leg ran. Where timestamps are missing, the recorded duration is used. Total elapsed time includes queue waits and pauses. 95% of finished runs waited this long or less in the queue. Queued now includes older work still waiting.')}
            </p>
        </>
    );
}

function WindowControls({ range, change }: { range: TrendWindow; change: (range: TrendWindow) => void }) {
    const { t } = useTranslation();
    const today = recentDays(1).through;
    return (
        <div className="flex flex-wrap items-end gap-3 text-xs">
            <label className="flex flex-col gap-1">
                {t('automation_trends.mode', 'Run type')}
                <select className={CONTROL} value={range.mode} onChange={e => change({ ...range, mode: e.target.value === 'tests' ? 'tests' : 'live' })}>
                    <option value="live">{t('automation_trends.live', 'Live runs')}</option>
                    <option value="tests">{t('automation_trends.tests', 'Tests and dry runs')}</option>
                </select>
            </label>
            <label className="flex flex-col gap-1">
                {t('automation_trends.from', 'From (UTC)')}
                <input type="date" className={CONTROL} max={today} value={range.from} onChange={e => change({ ...range, from: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1">
                {t('automation_trends.through', 'Through (UTC)')}
                <input type="date" className={CONTROL} max={today} value={range.through} onChange={e => change({ ...range, through: e.target.value })} />
            </label>
            {[7, 30].map(days => <button type="button" key={days} className={BUTTON} onClick={() => change({ ...range, ...recentDays(days) })}>
                {t('automation_trends.days', 'Last {days} days', { days })}
            </button>)}
        </div>
    );
}

export default function RunTrends({ scope, open }: { scope: RunScope; open: OpenEditor }) {
    const { t } = useTranslation();
    const [range, setRange] = useState<TrendWindow>(() => ({ ...recentDays(7), mode: 'live' }));
    const valid = validWindow(range);
    const query = useRunTrends(scope, range, valid);
    return (
        <section className="h-full overflow-y-auto text-[var(--text-primary)]">
            <div className="w-full mx-auto max-w-[110rem] px-4 py-4 flex flex-col gap-4">
                <div className="flex flex-wrap justify-between items-center gap-2">
                    <h3 className="flex gap-2 items-center font-semibold"><TrendingUp size={18} />{t('automation_trends.heading', 'Automation trends')}</h3>
                    <button className={BUTTON + ' inline-flex items-center gap-2'} type="button" disabled={!valid || query.isFetching} onClick={() => void query.refetch()}>
                        <RefreshCw size={14} />{t('automation_trends.refresh', 'Refresh')}
                    </button>
                </div>
                <WindowControls range={range} change={setRange} />
                {!valid && <p role="alert">{t('automation_trends.invalid', 'Choose up to 90 days ending today or earlier.')}</p>}
                {valid && query.isPending && <p role="status">{t('common.loading', 'Loading…')}</p>}
                {valid && query.isError && <p role="alert">{t('automation_trends.failed', 'Could not load trends for this scope. Check your access and try again.')}</p>}
                {valid && query.isSuccess && <Comparison data={query.data} open={scope === 'mine' ? open : null} />}
            </div>
        </section>
    );
}
