/**
 * Events — what visitors actually clicked.
 *
 * The old tab was one bar list of event NAMES ("cta_click 6") plus a permanent
 * "click an event above to see its properties" placeholder occupying half the
 * screen. Knowing that `cta_click` happened six times is close to useless; the
 * question is always WHICH button, in WHICH block, on WHICH page.
 *
 * That is answerable and always has been: the public renderer stamps
 * `label`, `href`, `block` and `blockType` onto every auto-tracked event, and
 * `/query/event-data` returns them. Nothing in the product read them.
 */
import { Zap, MousePointerClick, Layers, ExternalLink } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { blockLabel } from '../heatmap/model';
import { foldEventData, ctaLeaderboard, blockLeaderboard } from '../model';
import { SERIES, Empty, StatGrid, StatTile, fmt } from '../ui';
import { DRILL_ROW, META, ROW_LABEL, ROW_VALUE } from '../text';
import { cx, TEXT_MD, TEXT_XS } from '@/ui/cx';
import { Card, ErrorNote, Skeleton } from '../AsyncCard';
import { ACCENT, ShareBar, maxOf } from '../BarList';
import type { SectionProps } from '../ui.types';
import { useAnalyticsQuery } from '../useAnalyticsQuery';

const EVENT_LABELS: Record<string, { key: string; en: string }> = {
    cta_click: { key: 'cms_site.analytics.events.label_cta_click', en: 'Button & link clicks' },
    form_submit: { key: 'cms_site.analytics.events.label_form_submit', en: 'Form submissions' },
    outbound_click: { key: 'cms_site.analytics.events.label_outbound_click', en: 'Clicks to other sites' },
    file_download: { key: 'cms_site.analytics.events.label_file_download', en: 'File downloads' },
    contact_click: { key: 'cms_site.analytics.events.label_contact_click', en: 'E-mail and phone link clicks' },
};
const eventLabel = (name: string, t: TranslateFn) => (EVENT_LABELS[name] ? t(EVENT_LABELS[name].key, EVENT_LABELS[name].en) : name);

export default function EventsSection({ scope, onDrill }: SectionProps) {
    const { t } = useTranslation();
    const names = useAnalyticsQuery('query', 'metrics', scope, { params: { type: 'event', limit: 25 } });
    // pageSize is only forwardable because the proxy now allow-lists it —
    // without it we would silently only ever see Umami's first page.
    const detail = useAnalyticsQuery('query', 'event-data', scope, { params: { pageSize: 500 } });

    const nameRows = useMemo(() => (Array.isArray(names.payload) ? names.payload : [])
        .filter(r => r.x), [names.payload]);
    const total = nameRows.reduce((a, r) => a + (r.y || 0), 0);

    const events = useMemo(() => foldEventData(detail.payload), [detail.payload]);
    const ctas = useMemo(() => ctaLeaderboard(events), [events]);
    const blocks = useMemo(() => blockLeaderboard(events), [events]);

    if (names.loading) {
        return <div className="flex flex-col gap-4"><Skeleton height={120} /><Skeleton height={280} /></div>;
    }
    if (names.error) return <ErrorNote message={names.error} onRetry={names.reload} />;

    if (!nameRows.length) {
        return (
            <Card title={t('cms_site.analytics.events.title', 'Events')} icon={Zap}>
                <Empty text={t('cms_site.analytics.events.empty', 'No interactions recorded yet. The published site tracks button clicks, form submissions, outbound links and file downloads automatically — they appear here as soon as a visitor uses the site.')} />
            </Card>
        );
    }

    return (
        <div className="flex flex-col gap-4">
            <StatGrid min={200}>
                {nameRows.slice(0, 4).map((r, i) => (
                    <StatTile
                        key={r.x} icon={i === 0 ? MousePointerClick : Zap}
                        label={eventLabel(r.x, t)}
                        value={fmt(r.y || 0)}
                        color={i === 0 ? ACCENT : SERIES.secondary}
                        subtitle={r.x}
                    />
                ))}
            </StatGrid>

            <Card title={t('cms_site.analytics.events.clicked', 'What visitors clicked')} icon={MousePointerClick} action={
                <span className={META}>
                    {t('cms_site.analytics.events.interactions', '{n} interactions', { n: fmt(total) })}
                </span>
            }>
                {detail.loading ? <Skeleton height={240} />
                    : detail.error ? <ErrorNote message={detail.error} onRetry={detail.reload} compact />
                    : ctas.length === 0 ? (
                        <Empty text={t('cms_site.analytics.events.no_labels', 'These events carry no labels yet — republish the site so the tracker attaches them.')} />
                    ) : <CtaTable rows={ctas} />}
            </Card>

            <div className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-4">
                <Card title={t('cms_site.analytics.events.blocks', 'Which blocks earn the clicks')} icon={Layers} action={
                    <span className={META}>{t('cms_site.analytics.events.blocks_hint', 'across every page')}</span>
                }>
                    {detail.loading ? <Skeleton height={200} />
                        : blocks.length === 0 ? <Empty text={t('cms_site.analytics.events.no_blocks', 'No block attribution available for these events.')} />
                        : <BlockTable rows={blocks} />}
                </Card>

                <Card title={t('cms_site.analytics.events.types', 'Event types')} icon={Zap}>
                    <div className="flex flex-col gap-2">
                        {nameRows.map((r, i) => (
                            <button key={r.x} onClick={() => onDrill('event', r.x)}
                                title={t('cms_site.analytics.events.filter_by', 'Filter the dashboard by {value}', { value: r.x })}
                                type="button" className={DRILL_ROW}>
                                <div className="mb-1 flex justify-between gap-3">
                                    <span className={ROW_LABEL}>
                                        {eventLabel(r.x, t)}
                                    </span>
                                    <span className={ROW_VALUE}>{fmt(r.y || 0)}</span>
                                </div>
                                <ShareBar value={r.y || 0} of={total} />
                            </button>
                        ))}
                    </div>
                </Card>
            </div>
        </div>
    );
}

/** One CTA label with its click count and the block types it was placed in. */
interface CtaRow {
    key: string;
    label: string;
    href?: string | null;
    count: number;
    placements: { type: string; count: number }[];
}

/** One block type with its click count and the CTA labels clicked in it. */
interface BlockRow {
    type: string;
    count: number;
    labels: string[];
}

/** One row per distinct label, with where it was placed. */
function CtaTable({ rows }: { rows: CtaRow[] }) {
    const { t } = useTranslation();
    const peak = maxOf(rows.map(r => r.count));
    return (
        <div className="flex flex-col gap-3">
            {rows.slice(0, 20).map(r => (
                <div key={r.key}>
                    <div className="mb-1 flex items-baseline justify-between gap-3">
                        <span className="flex min-w-0 items-baseline gap-2">
                            <span className={cx('truncate font-medium text-[var(--ui-text)]', TEXT_MD)}>{r.label}</span>
                            {r.href && (
                                <span className={cx(META, 'inline-flex shrink-0 items-center gap-1')}>
                                    <ExternalLink className="size-3" aria-hidden="true" />
                                    {shortHref(r.href)}
                                </span>
                            )}
                        </span>
                        <span className={ROW_VALUE}>{fmt(r.count)}</span>
                    </div>
                    <ShareBar value={r.count} of={peak} />
                    {r.placements.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {r.placements.map(p => (
                                <span key={p.type} className={cx('rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] px-1.5 py-px text-[var(--ui-text-muted)]', TEXT_XS)}>
                                    {blockLabel(p.type, t)} · {fmt(p.count)}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
}

function BlockTable({ rows }: { rows: BlockRow[] }) {
    const { t } = useTranslation();
    const peak = maxOf(rows.map(r => r.count));
    return (
        <div className="flex flex-col gap-2">
            {rows.map(r => (
                <div key={r.type}>
                    <div className="mb-1 flex justify-between gap-3">
                        <span className={ROW_LABEL}>{blockLabel(r.type, t)}</span>
                        <span className={ROW_VALUE}>{fmt(r.count)}</span>
                    </div>
                    <ShareBar value={r.count} of={peak} />
                    {r.labels.length > 0 && (
                        <div className={cx(META, 'mt-1')}>
                            {r.labels.slice(0, 4).join(' · ')}{r.labels.length > 4 ? ` ${t('cms_site.analytics.events.more', '+{n} more', { n: r.labels.length - 4 })}` : ''}
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
}

/** Trim an href to something readable in a chip. */
function shortHref(href: unknown): string {
    const s = String(href);
    try {
        const u = new URL(s.includes('://') ? s : `https://${s}`);
        return `${u.hostname.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`.slice(0, 42);
    } catch {
        return s.slice(0, 42);
    }
}
