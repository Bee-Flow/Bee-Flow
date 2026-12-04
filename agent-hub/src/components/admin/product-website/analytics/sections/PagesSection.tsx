/**
 * Pages — does each page actually work?
 *
 * The old version was four ranked lists of the same dimension (path, title,
 * query, hostname), two of which are permanently empty on a marketing site, and
 * the only number any of them carried was a raw view count. A view count cannot
 * tell you whether a page works.
 *
 * `/report/breakdown` returns views, visitors, visits, bounces and totaltime
 * per row in ONE call, so a page can be judged on engagement instead of
 * popularity. That report was already allow-listed and entirely unused.
 */
import { FileText, Compass } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { pivot, type BreakdownRow, type PivotOut } from '../model';
import { rich } from '../rich';
import { SERIES, Empty, SortableTable, BreakdownTable, fmt, fmtDurationSec, rateClass } from '../ui';
import { DRILL_ROW, META, ROW_LABEL, ROW_VALUE } from '../text';
import { FilterChip } from '@/ui/FilterChip';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { Card, ErrorNote, Skeleton } from '../AsyncCard';
import { ShareBar, maxOf } from '../BarList';
import { useAnalyticsQuery } from '../useAnalyticsQuery';
import type { AnalyticsScope } from '../../analyticsApi';
import type { DrillHandler } from '../ui.types';

type SortKey = 'views' | 'visitors' | 'bounceRate' | 'avgTime';

interface PagesSectionProps {
    scope: AnalyticsScope;
    onDrill: DrillHandler;
}

export default function PagesSection({ scope, onDrill }: PagesSectionProps) {
    const { t } = useTranslation();
    const [sortKey, setSortKey] = useState<SortKey>('views');

    const breakdown = useAnalyticsQuery<BreakdownRow[]>('report', 'breakdown', scope, { body: { fields: ['path'] } });
    const titles = useAnalyticsQuery('query', 'metrics', scope, { params: { type: 'title', limit: 15 } });

    const rows = useMemo(() => {
        const p = pivot(breakdown.payload, ['path']);
        return p
            .filter(r => r.path)
            .sort((a, b) => (b[sortKey] || 0) - (a[sortKey] || 0));
    }, [breakdown.payload, sortKey]);

    const totals = useMemo(() => rows.reduce((a, r) => ({
        views: a.views + r.views,
        visitors: a.visitors + r.visitors,
        visits: a.visits + r.visits,
    }), { views: 0, visitors: 0, visits: 0 }), [rows]);

    const peakViews = useMemo(() => maxOf(rows.map(r => r.views)), [rows]);

    if (breakdown.loading) {
        return <div className="flex flex-col gap-4"><Skeleton height={320} /><Skeleton height={200} /></div>;
    }
    if (breakdown.error) return <ErrorNote message={breakdown.error} onRetry={breakdown.reload} />;

    const columns = [
        {
            key: 'path', label: t('cms_site.analytics.pages.page', 'Page'), width: '2fr',
            render: (r: PivotOut) => (
                <span title={t('cms_site.analytics.pages.filter_by', 'Filter the dashboard by {value}', { value: r.path })} className={cx('block truncate text-[var(--ui-text)] underline decoration-dotted underline-offset-[3px]', TEXT_MD)}>{r.path}</span>
            ),
        },
        {
            key: 'views', label: t('cms_site.analytics.pages.views', 'Views'), width: '110px', align: 'right',
            render: (r: PivotOut) => (
                <span className="inline-flex w-full items-center justify-end gap-2">
                    <ShareBar value={r.views} of={peakViews} width={40} />
                    <span className={cx(ROW_VALUE, 'min-w-[32px] text-right')}>{fmt(r.views)}</span>
                </span>
            ),
        },
        {
            key: 'visitors', label: t('cms_site.analytics.pages.visitors', 'Visitors'), width: '80px', align: 'right', foldBelow: 900 as const,
            render: (r: PivotOut) => <span className={cx('text-[var(--ui-text-muted)]', TEXT_MD)}>{fmt(r.visitors)}</span>,
        },
        {
            key: 'bounceRate', label: t('cms_site.analytics.pages.bounce', 'Bounce'), width: '80px', align: 'right',
            render: (r: PivotOut) => (r.bounceRate == null
                ? <span className={cx('text-[var(--ui-text-subtle)]', TEXT_MD)}>—</span>
                // Colour is a hint; the number is always printed beside it.
                : <span className={cx('font-medium tabular-nums', TEXT_MD, rateClass(r.bounceRate))}>
                    {Math.round(r.bounceRate)}%
                </span>),
        },
        {
            key: 'avgTime', label: t('cms_site.analytics.pages.time_on_page', 'Time on page'), width: '110px', align: 'right', foldBelow: 900 as const,
            render: (r: PivotOut) => (
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_MD)}>
                    {r.avgTime == null ? '—' : fmtDurationSec(r.avgTime)}
                </span>
            ),
        },
    ];

    return (
        <div className="flex flex-col gap-4">
            <Card title={t('cms_site.analytics.pages.title', 'Every page, by engagement')} icon={FileText} action={
                <div className="flex flex-wrap items-center gap-1">
                    <span className={cx(META, 'mr-1')}>{t('cms_site.analytics.pages.rank_by', 'rank by')}</span>
                    {[
                        { k: 'views', l: t('cms_site.analytics.pages.views', 'Views') },
                        { k: 'visitors', l: t('cms_site.analytics.pages.visitors', 'Visitors') },
                        { k: 'bounceRate', l: t('cms_site.analytics.pages.bounce', 'Bounce') },
                        { k: 'avgTime', l: t('cms_site.analytics.pages.time', 'Time') },
                    ].map(o => (
                        <FilterChip key={o.k} label={o.l} selected={sortKey === o.k} onChange={() => setSortKey(o.k as SortKey)} />
                    ))}
                </div>
            }>
                {rows.length === 0 ? (
                    <Empty text={t('cms_site.analytics.pages.no_pageviews', 'No pageviews in this period.')} />
                ) : (
                    <>
                        <SortableTable
                            columns={columns} data={rows.map((r, i) => ({ ...r, _key: `${i}-${r.path}` }))}
                            maxRows={25} emptyText={t('cms_site.analytics.pages.no_pageviews', 'No pageviews in this period.')}
                            onRowClick={(r) => onDrill('path', r.path)}
                        />
                        <div className={cx('flex flex-wrap gap-x-5 gap-y-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                            <span>{rich(t('cms_site.analytics.pages.pages_visited', '{n} pages visited'), { n: <strong className="font-medium text-[var(--ui-text)]">{fmt(rows.length)}</strong> })}</span>
                            <span>{rich(t('cms_site.analytics.pages.total_views', '{n} views'), { n: <strong className="font-medium text-[var(--ui-text)]">{fmt(totals.views)}</strong> })}</span>
                            <span>
                                {rich(t('cms_site.analytics.pages.pages_per_visit', '{n} pages per visit'), {
                                    n: <strong className="font-medium text-[var(--ui-text)]">
                                        {totals.visits ? (totals.views / totals.visits).toFixed(1) : '—'}
                                    </strong>,
                                })}
                            </span>
                        </div>
                    </>
                )}
            </Card>

            <div className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-4">
                <Card title={t('cms_site.analytics.pages.by_title', 'By page title')} icon={Compass} action={
                    <span className={META}>
                        {t('cms_site.analytics.pages.by_title_hint', 'useful when several paths share a template')}
                    </span>
                }>
                    {titles.loading ? <Skeleton height={180} />
                        : titles.error ? <ErrorNote message={titles.error} onRetry={titles.reload} compact />
                        : <BreakdownTable rows={titles.payload} labelHeader={t('cms_site.analytics.pages.title_header', 'Title')} maxRows={10}
                            blankLabel={t('cms_site.analytics.pages.untitled', 'Untitled')} emptyText={t('cms_site.analytics.pages.no_titles', 'No titles recorded.')}
                            onDrill={(v) => onDrill('title', v)} />}
                </Card>

                <EntryPages scope={scope} onDrill={onDrill} />
            </div>
        </div>
    );
}

/**
 * Where visits START.
 *
 * Umami has no entry-page dimension, but a visit's landing page is what
 * `visits` counts per path: a page with visits ≈ views is where people arrive,
 * a page with far more views than visits is one they navigate to. Presented as
 * exactly that ratio rather than pretending to be a true entry report.
 */
interface EntryPagesProps {
    scope: AnalyticsScope;
    onDrill: DrillHandler;
}

function EntryPages({ scope, onDrill }: EntryPagesProps) {
    const { t } = useTranslation();
    const breakdown = useAnalyticsQuery<BreakdownRow[]>('report', 'breakdown', scope, { body: { fields: ['path'] } });
    const rows = useMemo(() => pivot(breakdown.payload, ['path'])
        .filter(r => r.path && r.visits > 0)
        .sort((a, b) => b.visits - a.visits)
        .slice(0, 10), [breakdown.payload]);
    const peak = maxOf(rows.map(r => r.visits));

    return (
        <Card title={t('cms_site.analytics.pages.entry', 'Where visits start')} icon={Compass} action={
            <span className={META}>{t('cms_site.analytics.pages.entry_hint', 'visits, not views')}</span>
        }>
            {breakdown.loading ? <Skeleton height={180} />
                : breakdown.error ? <ErrorNote message={breakdown.error} onRetry={breakdown.reload} compact />
                : rows.length === 0 ? <Empty text={t('cms_site.analytics.pages.no_visits', 'No visits in this period.')} />
                : (
                    <div className="flex flex-col gap-2">
                        {rows.map((r, i) => (
                            <button key={`${i}-${r.path}`} onClick={() => onDrill('path', r.path)}
                                type="button" className={DRILL_ROW}>
                                <div className="mb-1 flex justify-between gap-3">
                                    <span className={cx(ROW_LABEL, 'truncate')}>{r.path}</span>
                                    <span className={ROW_VALUE}>
                                        {fmt(r.visits)}
                                    </span>
                                </div>
                                <ShareBar value={r.visits} of={peak} color={SERIES.secondary} />
                            </button>
                        ))}
                    </div>
                )}
        </Card>
    );
}
