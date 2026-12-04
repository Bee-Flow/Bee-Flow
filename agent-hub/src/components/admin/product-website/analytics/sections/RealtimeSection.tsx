/**
 * Realtime — what is happening on the site right now.
 *
 * Polls /query/realtime every 5s via useAnalyticsQuery, which pauses while the
 * tab is hidden so a backgrounded dashboard doesn't hammer Umami.
 *
 * Two things changed here. The headline counters used to be derived from an
 * `__type` discriminator on the event rows, which is not present on every
 * Umami build — when it is missing the tiles silently read zero while the feed
 * below them scrolls. They now come from `totals`, which the endpoint has been
 * returning all along. And `series` — per-minute views and visitors — was
 * likewise unused; it is the difference between a log tail and something you
 * can watch a launch land on.
 *
 * The endpoint takes neither a date range nor filters (`window: false` on the
 * server), so this section declares itself rangeless and filterless and the
 * shell hides both controls. Showing a "Last 7 days" picker over a live feed
 * that ignores it is just a lie with a dropdown.
 */
import { Activity, Eye, Globe, FileText, Share2, Zap, Radio } from 'lucide-react';
import { useMemo } from 'react';
import type { SVGProps } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import MinuteBars from '../charts/MinuteBars';
import type { MinuteBucket } from '../charts/MinuteBars';
import { CHIP_WARNING, DOT_LIVE } from '@/components/mcpLibrary/ui';
import { SERIES, Empty, SkeletonGrid, StatGrid, StatTile, mapToRows, fmtAgo, fmt } from '../ui';
import { HINT, META } from '../text';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import { Card, ErrorNote, Skeleton } from '../AsyncCard';
import { ACCENT, BarList } from '../BarList';
import type { DrillHandler, SectionProps } from '../ui.types';
import { useAnalyticsQuery } from '../useAnalyticsQuery';
import { parseBucket, floorTo } from '../window';
import type { SeriesPoint } from '../window';

const POLL_MS = 5000;
const WINDOW_MIN = 30;

/** One row of the realtime feed; a row with an `eventName` is a custom event, without one a pageview. */
interface RealtimeEvent {
    sessionId?: string;
    createdAt: number | string;
    eventName?: string | null;
    urlPath?: string | null;
    browser?: string | null;
    os?: string | null;
    country?: string | null;
}

/** `/query/realtime`: Umami's realtime block, totals and the three count maps. */
interface RealtimePayload {
    series?: { views?: SeriesPoint[]; visitors?: SeriesPoint[] } | null;
    totals?: { views?: number; visitors?: number; events?: number };
    events?: RealtimeEvent[];
    urls?: unknown;
    referrers?: unknown;
    countries?: unknown;
}

/** `/query/active`: the visitor count under `visitors` (or `x` on older builds). */
interface ActivePayload {
    visitors?: number;
    x?: number;
}

/** Umami's per-minute series → a dense 30-minute strip ending now. */
function toMinuteStrip(series: { views?: SeriesPoint[]; visitors?: SeriesPoint[] } | null | undefined): MinuteBucket[] {
    const views = new Map<number, number>();
    const visitors = new Map<number, number>();
    for (const p of Array.isArray(series?.views) ? series.views : []) {
        const t = parseBucket(p.x);
        if (Number.isFinite(t)) views.set(floorTo(t, 'minute'), Number(p.y) || 0);
    }
    for (const p of Array.isArray(series?.visitors) ? series.visitors : []) {
        const t = parseBucket(p.x);
        if (Number.isFinite(t)) visitors.set(floorTo(t, 'minute'), Number(p.y) || 0);
    }
    // Umami's stamps are wall-clock-as-UTC; anchor the strip on the newest
    // bucket it reported so the two agree even if our clock drifts.
    const newest = Math.max(...views.keys(), ...visitors.keys(), floorTo(Date.now(), 'minute'));
    const out: MinuteBucket[] = [];
    for (let i = WINDOW_MIN - 1; i >= 0; i--) {
        const t = newest - i * 60_000;
        out.push({ t, value: views.get(t) || 0, overlay: visitors.get(t) || 0 });
    }
    return out;
}

export default function RealtimeSection({ scope, onDrill }: SectionProps) {
    const { t } = useTranslation();
    const { payload, loading, error, reload } = useAnalyticsQuery<RealtimePayload>('query', 'realtime', scope, { pollMs: POLL_MS });
    const active = useAnalyticsQuery<ActivePayload>('query', 'active', scope, { pollMs: POLL_MS });

    const strip = useMemo(() => toMinuteStrip(payload?.series), [payload]);

    if (loading && !payload) {
        return (
            <div className="flex flex-col gap-4">
                <SkeletonGrid count={4} height={78} />
                <Skeleton height={140} />
                <Skeleton height={240} />
            </div>
        );
    }
    if (error) return <ErrorNote message={error} onRetry={reload} />;

    const totals = payload?.totals || {};
    const events: RealtimeEvent[] = Array.isArray(payload?.events) ? payload.events : [];
    const urls = mapToRows(payload?.urls);
    const referrers = mapToRows(payload?.referrers);
    const countries = mapToRows(payload?.countries);

    // A row with an eventName is a custom event; without one it is a pageview.
    // That holds on every build, unlike the `__type` marker.
    const custom = events.filter(e => e.eventName);
    const onlineNow = active.payload?.visitors ?? active.payload?.x ?? null;

    return (
        <div className="flex flex-col gap-4">
            <StatGrid>
                <StatTile icon={Activity} label={t('cms_site.analytics.realtime.online', 'Online now')} color={ACCENT}
                    value={onlineNow != null ? fmt(onlineNow) : '—'}
                    subtitle={t('cms_site.analytics.realtime.active_5', 'active in the last 5 minutes')} />
                <StatTile icon={Eye} label={t('cms_site.analytics.realtime.pageviews', 'Pageviews')} value={fmt(totals.views || 0)} color={SERIES.secondary}
                    subtitle={t('cms_site.analytics.realtime.last_minutes', 'last {n} minutes', { n: WINDOW_MIN })} />
                <StatTile icon={Users2} label={t('cms_site.analytics.realtime.visitors', 'Visitors')} value={fmt(totals.visitors || 0)} color={SERIES.primary}
                    subtitle={t('cms_site.analytics.realtime.last_minutes', 'last {n} minutes', { n: WINDOW_MIN })} />
                <StatTile icon={Zap} label={t('cms_site.analytics.realtime.events', 'Events')} value={fmt(totals.events || 0)} color={SERIES.warn}
                    subtitle={t('cms_site.analytics.realtime.events_hint', 'clicks, form submits')} />
            </StatGrid>

            <Card title={t('cms_site.analytics.realtime.half_hour', 'The last half hour')} icon={Radio} action={<LiveDot />}>
                <MinuteBars
                    buckets={strip}
                    color={ACCENT}
                    overlayColor={SERIES.secondary}
                    caption={t('cms_site.analytics.realtime.caption', 'bars = pageviews · overlay = visitors')}
                    height={84}
                />
            </Card>

            <div className="grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-4">
                <Card title={t('cms_site.analytics.realtime.pages', 'Pages being read')} icon={FileText}>
                    <BarList rows={urls} onDrill={(v) => onDrill('path', v)}
                        emptyText={t('cms_site.analytics.realtime.no_pages', 'Nobody on the site right now.')} />
                </Card>
                <Card title={t('cms_site.analytics.realtime.referrers', 'Arriving from')} icon={Share2}>
                    <BarList rows={referrers} onDrill={(v) => onDrill('referrer', v)}
                        emptyText={t('cms_site.analytics.realtime.no_referrers', 'Everyone came direct.')} />
                </Card>
                <Card title={t('cms_site.analytics.realtime.countries', 'Countries')} icon={Globe}>
                    <BarList rows={countries} onDrill={(v) => onDrill('country', v)}
                        emptyText={t('cms_site.analytics.realtime.no_countries', 'No location data — this needs a GeoLite2 database on the Umami container.')} />
                </Card>
            </div>

            <Card title={t('cms_site.analytics.realtime.now', 'Happening now')} icon={Activity} action={<LiveDot />}>
                {events.length === 0 ? (
                    <Empty text={t('cms_site.analytics.realtime.no_activity', 'No activity yet. Open your published site in another tab to see it appear here.')} />
                ) : (
                    <div className="flex max-h-[380px] flex-col gap-1.5 overflow-y-auto">
                        {events.slice(0, 60).map((e, i) => (
                            <ActivityRow key={`${e.sessionId}-${e.createdAt}-${i}`} event={e} onDrill={onDrill} />
                        ))}
                    </div>
                )}
                {custom.length > 0 && (
                    <p className={HINT}>
                        {t('cms_site.analytics.realtime.interactions', '{n} of these are interactions, not just page loads.', { n: fmt(custom.length) })}
                    </p>
                )}
            </Card>
        </div>
    );
}

function ActivityRow({ event: e, onDrill }: { event: RealtimeEvent; onDrill?: DrillHandler }) {
    const { t } = useTranslation();
    const isEvent = !!e.eventName;
    return (
        <div className={`flex items-center gap-3 rounded-r-[var(--ui-radius-md)] rounded-l-[2px] border-l-2 bg-[var(--ui-bg-subtle)] px-3 py-1.5 ${isEvent ? 'border-[var(--ui-warning)]' : 'border-transparent'}`}>
            {isEvent && <span className={`${CHIP_WARNING} shrink-0`}>{e.eventName}</span>}
            <button
                type="button"
                onClick={() => e.urlPath && onDrill?.('path', e.urlPath)}
                title={e.urlPath ? t('cms_site.analytics.common.filter_by', 'Filter by {value}', { value: e.urlPath }) : undefined}
                className={cx('min-w-0 flex-1 truncate rounded-[var(--ui-radius-sm)] bg-transparent p-0 text-left text-[var(--ui-text)]', TEXT_MD, FOCUS_RING, e.urlPath ? 'cursor-pointer hover:underline' : 'cursor-default')}
            >{e.urlPath || '/'}</button>
            <span className={cx(META, 'shrink-0')}>
                {[e.browser, e.os, e.country].filter(Boolean).join(' · ')}
            </span>
            <span className={cx(META, 'min-w-[64px] shrink-0 text-right')}>
                {fmtAgo(e.createdAt, undefined, t)}
            </span>
        </div>
    );
}

function LiveDot() {
    const { t } = useTranslation();
    return (
        <span className={cx(META, 'inline-flex items-center gap-1.5')}>
            <span aria-hidden="true" className={`${DOT_LIVE} animate-pulse`} />
            {t('cms_site.analytics.realtime.live_every', 'live · every {n}s', { n: POLL_MS / 1000 })}
        </span>
    );
}

// lucide's Users icon under a local name, so the import list stays honest about
// what each tile shows.
function Users2(props: SVGProps<SVGSVGElement>) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" {...props}>
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
    );
}
