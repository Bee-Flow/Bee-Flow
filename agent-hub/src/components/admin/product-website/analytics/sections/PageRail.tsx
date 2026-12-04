import { Flame, MousePointerClick, MoveVertical, ExternalLink } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Empty, fmt, pillClass } from '../ui';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { Select } from '@/ui/fields';
import { cx } from '@/ui/cx';
import { Card, ErrorNote, Skeleton } from '../AsyncCard';
import type { PageRailProps, FigureProps } from './HeatmapSection.types';
import { EYEBROW, SECONDARY_BTN } from '@/components/mcpLibrary/ui';

const MODES = [
    { id: 'click', labelKey: 'cms_site.analytics.heatmap.mode_click', label: 'Clicks', icon: MousePointerClick },
    { id: 'scroll', labelKey: 'cms_site.analytics.heatmap.mode_scroll', label: 'Scroll depth', icon: MoveVertical },
];

export function PageRail({
    index, pages, urlPath, onSelectPath, mode, onSelectMode,
    widthGroups, activeWidth, onSelectWidth, clicks, sessions, views,
}: PageRailProps) {
    const { t } = useTranslation();
    return (
        <Card title={t('cms_site.analytics.heatmap.title', 'Heatmap')} icon={Flame} action={
            <SegmentedControl
                label={t('cms_site.analytics.heatmap.title', 'Heatmap')}
                value={mode}
                onChange={onSelectMode}
                options={MODES.map(m => ({ id: m.id, label: t(m.labelKey, m.label), icon: m.icon }))}
            />
        }>
            {index.error ? <ErrorNote message={index.error} onRetry={index.reload} compact />
                : index.loading ? <Skeleton height={54} />
                : pages.length === 0 ? (
                    <Empty text={t('cms_site.analytics.heatmap.no_clicks', 'No clicks recorded yet. Recording starts once a visitor accepts your cookie banner.')} />
                ) : (
                    <div className="flex flex-wrap items-end gap-4">
                        <label className="flex min-w-0 flex-col gap-1">
                            <span className={EYEBROW}>{t('cms_site.analytics.heatmap.page', 'Page')}</span>
                            <Select value={urlPath} onChange={(e) => onSelectPath(e.target.value)} wrapperClassName="w-[280px] max-w-full">
                                {pages.map(p => (
                                    <option key={p.urlPath} value={p.urlPath}>
                                        {t('cms_site.analytics.heatmap.page_option', '{path} — {n} clicks', { path: p.urlPath, n: fmt(p.count) })}
                                    </option>
                                ))}
                            </Select>
                        </label>

                        {widthGroups.length > 1 && (
                            <div className="flex flex-col gap-1">
                                <span className={EYEBROW}>{t('cms_site.analytics.heatmap.captured_at', 'Captured at')}</span>
                                <div className="flex gap-1.5">
                                    {widthGroups.map(g => (
                                        <button key={g.width} onClick={() => onSelectWidth(g.width)}
                                            title={t('cms_site.analytics.heatmap.width_title', '{clicks} clicks at {width}px wide', { clicks: fmt(g.clicks), width: g.width })}
                                            type="button" aria-pressed={activeWidth === g.width} className={cx(pillClass(activeWidth === g.width), 'h-8')}>
                                            {g.width}px · {Math.round(g.share)}%
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="ml-auto flex gap-5">
                            <Figure label={t('cms_site.analytics.heatmap.fig_clicks', 'Clicks')} value={fmt(clicks)} />
                            <Figure label={t('cms_site.analytics.heatmap.fig_sessions', 'Sessions')} value={fmt(sessions)} />
                            {views > 0 && <Figure label={t('cms_site.analytics.heatmap.fig_views', 'Views')} value={fmt(views)} />}
                        </div>

                        <a href={urlPath} target="_blank" rel="noreferrer" className={SECONDARY_BTN}>
                            {t('cms_site.analytics.heatmap.open_live', 'Open live page')} <ExternalLink className="size-4" aria-hidden="true" />
                        </a>
                    </div>
                )}
        </Card>
    );
}

function Figure({ label, value }: FigureProps) {
    return (
        <div>
            <div className={EYEBROW}>{label}</div>
            <div className="text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] tabular-nums text-[var(--ui-text)]">{value}</div>
        </div>
    );
}

