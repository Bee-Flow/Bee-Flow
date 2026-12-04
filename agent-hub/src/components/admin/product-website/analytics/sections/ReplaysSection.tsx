/**
 * Sessions — who visited, what they did, and which visit is worth watching.
 *
 * Three things were wrong with the old "Replays" tab. It hid behind the
 * recorder toggle and fetched nothing when recording was off — even though the
 * `sessions` resource needs no recorder at all, so switching recording off hid
 * data that was still being collected. It was a chronological dump, which
 * cannot answer "which of these is worth fourteen minutes of my time". And its
 * one headline number was wrong by three orders of magnitude: Umami reports
 * `duration` in milliseconds and it was formatted as seconds, so an 11.8-second
 * recording printed as "196m 21s".
 *
 * Playback still opens Umami's own player in a new tab. Rendering rrweb here
 * would mean a new dependency and re-implementing a video player; that is
 * deliberately deferred, and the UI says so rather than pretending.
 */
import { Video, ShieldAlert, ExternalLink, Monitor, Globe, Play, Users } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { sessionSignals } from '../model';
import { rich } from '../rich';
import { SERIES, Empty, StatGrid, StatTile, fmt, fmtDurationMs, fmtAgo } from '../ui';
import { HINT, META } from '../text';
import { Button } from '@/ui/Button';
import { FilterChip } from '@/ui/FilterChip';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Card, ErrorNote, Skeleton } from '../AsyncCard';
import { ACCENT } from '../BarList';
import { useAnalyticsQuery } from '../useAnalyticsQuery';
import type { AnalyticsScope, AnalyticsSite } from '../../analyticsApi';
import type { DrillHandler } from '../ui.types';
import { SECONDARY_BTN, DOT_LIVE, ALERT_WARNING } from '@/components/mcpLibrary/ui';

/** A visit as `/query/sessions` returns it. */
type SessionRecord = {
    id: string; firstAt: string; lastAt: string; views: number; visits?: number; events?: number | string;
    browser?: string; os?: string; device?: string; screen?: string; country?: string;
};

/** A recording chunk as `/query/replays` returns it. */
type ReplayRecord = { id: string; sessionId: string; startedAt: string; endedAt: string };

/** A visit joined to its longest recording, with the signals that rank it. */
type SessionListRow = {
    session: SessionRecord;
    replay: ReplayRecord | null;
    reasons: string[];
    duration: number;
    views: number;
    events: number;
};

const FILTERS = [
    { id: 'all', labelKey: 'cms_site.analytics.replays.filter_all', label: 'All' },
    { id: 'engaged', labelKey: 'cms_site.analytics.replays.filter_engaged', label: 'Engaged' },
    { id: 'recorded', labelKey: 'cms_site.analytics.replays.filter_recorded', label: 'Recorded' },
    { id: 'bounced', labelKey: 'cms_site.analytics.replays.filter_bounced', label: 'Bounced' },
];

interface ReplaysSectionProps {
    scope: AnalyticsScope;
    site: AnalyticsSite | null;
    settings?: { url?: string | null } | null;
    onOpenSettings: React.MouseEventHandler<HTMLButtonElement>;
    onDrill: DrillHandler;
}

export default function ReplaysSection({ scope, site, settings, onOpenSettings, onDrill }: ReplaysSectionProps) {
    const { t } = useTranslation();
    const [filter, setFilter] = useState('all');
    const recording = !!site?.recording;

    // Sessions need no recorder — fetch them regardless of the toggle.
    const sessions = useAnalyticsQuery<{ data?: SessionRecord[] }>('query', 'sessions', scope, { params: { pageSize: 200 } });
    const replays = useAnalyticsQuery<{ data?: ReplayRecord[] }>('query', 'replays', scope, {
        params: { pageSize: 200 }, enabled: recording,
    });

    const rows = useMemo(() => {
        const list = Array.isArray(sessions.payload?.data) ? sessions.payload.data : [];
        const replayList = Array.isArray(replays.payload?.data) ? replays.payload.data : [];
        const bySession = new Map<string, ReplayRecord & { _span: number }>();
        for (const r of replayList) {
            // Keep the longest recording per session — a session can produce
            // several chunks and only one is worth linking to.
            const cur = bySession.get(r.sessionId);
            const span = Date.parse(r.endedAt) - Date.parse(r.startedAt);
            if (!cur || span > cur._span) bySession.set(r.sessionId, { ...r, _span: span });
        }
        return list
            .map(s => {
                const replay = bySession.get(s.id) || null;
                return { session: s, replay, ...sessionSignals(s, { events: Number(s.events) || 0, replay, t }) };
            })
            .sort((a: { score: number; session: { lastAt: string; }; }, b: { score: number; session: { lastAt: string; }; }) => b.score - a.score || Date.parse(b.session.lastAt) - Date.parse(a.session.lastAt));
    }, [sessions.payload, replays.payload, t]);

    const shown = useMemo(() => rows.filter(r => {
        if (filter === 'engaged') return r.events > 0 || r.views >= 4;
        if (filter === 'recorded') return r.hasReplay;
        if (filter === 'bounced') return r.views === 1 && r.duration < 10_000;
        return true;
    }), [rows, filter]);

    const totals = useMemo(() => ({
        sessions: rows.length,
        recorded: rows.filter(r => r.hasReplay).length,
        engaged: rows.filter(r => r.events > 0).length,
        avg: rows.length ? rows.reduce((a, r) => a + r.duration, 0) / rows.length : 0,
    }), [rows]);

    if (sessions.loading) {
        return <div className="flex flex-col gap-4"><Skeleton height={100} /><Skeleton height={320} /></div>;
    }
    if (sessions.error) return <ErrorNote message={sessions.error} onRetry={sessions.reload} />;

    const base = (settings?.url || '').replace(/\/+$/, '');
    const websiteId = site?.websiteId;

    return (
        <div className="flex flex-col gap-4">
            <RecordingStrip recording={recording} totals={totals} site={site} onOpenSettings={onOpenSettings} />

            <StatGrid>
                <StatTile icon={Users} label={t('cms_site.analytics.replays.sessions', 'Sessions')} value={fmt(totals.sessions)} color={ACCENT} />
                <StatTile icon={Monitor} label={t('cms_site.analytics.replays.avg_length', 'Avg. length')} value={fmtDurationMs(totals.avg)} color={SERIES.secondary} />
                <StatTile icon={Play} label={t('cms_site.analytics.replays.interacted', 'Interacted')} value={fmt(totals.engaged)} color={SERIES.primary}
                    subtitle={t('cms_site.analytics.replays.interacted_hint', 'clicked or submitted something')} />
                <StatTile icon={Video} label={t('cms_site.analytics.replays.recorded', 'Recorded')} value={fmt(totals.recorded)} color={SERIES.warn}
                    subtitle={totals.sessions ? t('cms_site.analytics.replays.recorded_pct', '{pct}% of sessions', { pct: Math.round((totals.recorded / totals.sessions) * 100) }) : undefined} />
            </StatGrid>

            <Card title={t('cms_site.analytics.replays.visits', 'Visits')} icon={Users} action={
                <div className="flex flex-wrap gap-1">
                    {FILTERS.map(f => (
                        <FilterChip key={f.id} label={t(f.labelKey, f.label)} selected={filter === f.id} onChange={() => setFilter(f.id)} />
                    ))}
                </div>
            }>
                {shown.length === 0 ? (
                    <Empty text={filter === 'all'
                        ? t('cms_site.analytics.replays.no_sessions', 'No sessions in this period.')
                        : t('cms_site.analytics.replays.no_match', 'No sessions match that filter in this period.')} />
                ) : (
                    <div className="flex max-h-[560px] flex-col gap-1.5 overflow-y-auto">
                        {shown.slice(0, 100).map(r => (
                            <SessionRow key={r.session.id} row={r} base={base} websiteId={websiteId} onDrill={onDrill} />
                        ))}
                    </div>
                )}
                {shown.length > 100 && (
                    <p className={HINT}>
                        {t('cms_site.analytics.replays.showing', 'Showing the 100 most notable of {n} — narrow the date range to see the rest.', { n: fmt(shown.length) })}
                    </p>
                )}
            </Card>

            {recording && (
                <p className={HINT}>
                    {t('cms_site.analytics.replays.playback', 'Playback opens in Umami — the player itself is not embedded here.')}
                </p>
            )}
        </div>
    );
}

function SessionRow({ row, base, websiteId, onDrill }: { row: SessionListRow; base: string; websiteId?: string | null; onDrill: DrillHandler }) {
    const { t } = useTranslation();
    const { session: s, replay, reasons, duration, views, events } = row;
    const href = replay && base && websiteId
        ? `${base}/websites/${websiteId}/replays/${replay.id}`
        : null;

    return (
        <div className={`flex items-center gap-3 rounded-[var(--ui-radius-md)] border-l-2 bg-[var(--ui-bg-subtle)] px-3 py-2 ${events > 0 ? 'border-[var(--chart-1)]' : 'border-transparent'}`}>
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-2">
                    <span className={cx('text-[var(--ui-text)]', TEXT_MD)}>
                        {fmtAgo(s.lastAt, undefined, t)}
                    </span>
                    {reasons.map(rs => (
                        <span key={rs} className={cx('rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-surface)] px-1.5 py-px text-[var(--ui-text-muted)]', TEXT_XS)}>{rs}</span>
                    ))}
                </div>
                <div className={cx('mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[var(--ui-text-muted)]', TEXT_XS)}>
                    <span className="inline-flex items-center gap-1">
                        <Monitor className="size-3.5" aria-hidden="true" />
                        {[s.browser, s.os, s.device].filter(Boolean).join(' · ') || t('cms_site.analytics.replays.unknown_device', 'unknown device')}
                        {s.screen ? ` · ${s.screen}` : ''}
                    </span>
                    {s.country && (
                        <button type="button" onClick={() => onDrill?.('country', s.country)}
                            className={cx('inline-flex cursor-pointer items-center gap-1 rounded-[var(--ui-radius-sm)] bg-transparent p-0 text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] hover:underline', TEXT_XS, FOCUS_RING)}>
                            <Globe className="size-3.5" aria-hidden="true" />{s.country}
                        </button>
                    )}
                    <span>
                        {fmtDurationMs(duration)} · {views === 1 ? t('cms_site.analytics.replays.page_one', '{n} page', { n: fmt(views) }) : t('cms_site.analytics.replays.page_many', '{n} pages', { n: fmt(views) })}
                        {events > 0 ? ` · ${events === 1 ? t('cms_site.analytics.replays.interaction_one', '{n} interaction', { n: fmt(events) }) : t('cms_site.analytics.replays.interaction_many', '{n} interactions', { n: fmt(events) })}` : ''}
                    </span>
                </div>
            </div>
            {href ? (
                <a href={href} target="_blank" rel="noreferrer" className={`${SECONDARY_BTN} shrink-0`}>
                    {t('cms_site.analytics.replays.play', 'Play')} <ExternalLink className="size-4" aria-hidden="true" />
                </a>
            ) : (
                <span className={cx(META, 'shrink-0')}>{t('cms_site.analytics.replays.not_recorded', 'not recorded')}</span>
            )}
        </div>
    );
}

/**
 * "Why do I have 200 sessions but only 12 recordings?" — the first question
 * this tab has to answer, before anything else on it makes sense.
 */
interface RecordingStripProps {
    recording: boolean;
    totals: { sessions: number; recorded: number; engaged: number; avg: number };
    site: AnalyticsSite | null;
    onOpenSettings: React.MouseEventHandler<HTMLButtonElement>;
}

function RecordingStrip({ recording, totals, site, onOpenSettings }: RecordingStripProps) {
    const { t } = useTranslation();
    if (!recording) {
        return (
            <div className={cx(ALERT_WARNING, 'flex-wrap px-4 py-3 sm:flex-nowrap')}>
                <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span className="flex-1">
                    <strong>{site?.name
                        ? t('cms_site.analytics.replays.off_named', 'Session recording is off for “{name}”.', { name: site.name })
                        : t('cms_site.analytics.replays.off_site', 'Session recording is off for this site.')}</strong>{' '}
                    {t('cms_site.analytics.replays.off_body', 'Every visit below is still being counted — recording only adds replay and heatmaps on top. It captures clicks, scrolling and page structure, so it runs only for visitors who accepted your cookie banner, in every consent mode, and form inputs are masked.')}
                </span>
                <Button variant="secondary" size="sm" onClick={onOpenSettings} className="shrink-0">{t('cms_site.analytics.replays.turn_on', 'Turn it on')}</Button>
            </div>
        );
    }

    const pct = totals.sessions ? Math.round((totals.recorded / totals.sessions) * 100) : 0;
    return (
        <div className={cx('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-4 py-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
            <span aria-hidden="true" className={DOT_LIVE} />
            <span className="min-w-0 flex-1">
                {rich(t('cms_site.analytics.replays.on_status', 'Recording on, inputs masked · {count} sessions recorded ({pct}%). The rest declined the cookie banner — that is expected, not a fault.'), {
                    count: <strong className="font-medium text-[var(--ui-text)]">
                        {t('cms_site.analytics.replays.on_count', '{recorded} of {total}', { recorded: fmt(totals.recorded), total: fmt(totals.sessions) })}
                    </strong>,
                    pct,
                })}
            </span>
            <Button variant="ghost" size="sm" onClick={onOpenSettings} className="shrink-0">{t('cms_site.analytics.replays.settings_link', 'Recording settings →')}</Button>
        </div>
    );
}
