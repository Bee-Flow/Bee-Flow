/**
 * Behavior — funnels, user journeys, retention and goals.
 *
 * These reports are computed by Umami from pageviews plus the custom events the
 * public renderer emits (cta_click, form_submit, outbound_click, file_download).
 *
 * Response shapes differ a little between Umami builds, so every reader here is
 * tolerant: it accepts the documented shape and the obvious variants, and falls
 * back to an honest empty state rather than rendering a confident wrong number.
 */
import { Filter, GitBranch, Repeat, Target, Plus, X } from 'lucide-react';
import React, { useState } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { Empty, fmt, paletteAt } from '../ui';
import { HINT, META } from '../text';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { Select } from '@/ui/fields';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Card, ErrorNote, Skeleton } from '../AsyncCard';
import { tint } from '../BarList';
import { useAnalyticsQuery } from '../useAnalyticsQuery';
import type { XYRow } from '../ui.types';
import type { Listish, BehaviorSectionProps, FunnelRow, Step, FunnelPanelProps, JourneyRow, JourneyPanelProps, RetentionRow, RetentionPanelProps, GoalPayload, GoalsPanelProps } from './BehaviorSection.types';
import { readFunnel, defaultSteps, readJourneys, readRetention } from './BehaviorSection.helpers';

const TABS = [
    { id: 'funnel', labelKey: 'cms_site.analytics.behavior.tab_funnel', label: 'Funnel', icon: Filter },
    { id: 'journey', labelKey: 'cms_site.analytics.behavior.tab_journeys', label: 'Journeys', icon: GitBranch },
    { id: 'retention', labelKey: 'cms_site.analytics.behavior.tab_retention', label: 'Retention', icon: Repeat },
    { id: 'goals', labelKey: 'cms_site.analytics.behavior.tab_goals', label: 'Goals', icon: Target },
];

const TAB_PREFIX = 'analytics-behavior';

export default function BehaviorSection({ scope, onDrill }: BehaviorSectionProps) {
    const { t } = useTranslation();
    const [tab, setTab] = useState('funnel');
    return (
        <div className="flex flex-col gap-4">
            <Tabs
                items={TABS.map(tb => ({ id: tb.id, label: t(tb.labelKey, tb.label) }))}
                value={tab}
                onChange={setTab}
                label={t('cms_site.analytics.nav.behavior', 'Behavior')}
                idPrefix={TAB_PREFIX}
            />
            <div role="tabpanel" id={tabPanelId(TAB_PREFIX, tab)} aria-labelledby={tabId(TAB_PREFIX, tab)} className="flex flex-col gap-4">
                {tab === 'funnel' && <FunnelPanel scope={scope} />}
                {tab === 'journey' && <JourneyPanel scope={scope} onDrill={onDrill} />}
                {tab === 'retention' && <RetentionPanel scope={scope} />}
                {tab === 'goals' && <GoalsPanel scope={scope} />}
            </div>
        </div>
    );
}

// ── Funnel ───────────────────────────────────────────────────────────

function FunnelPanel({ scope }: FunnelPanelProps) {
    const { t } = useTranslation();
    const pages = useAnalyticsQuery<XYRow[]>('query', 'metrics', scope, { params: { type: 'path', limit: 30 } });
    const events = useAnalyticsQuery<XYRow[]>('query', 'metrics', scope, { params: { type: 'event', limit: 30 } });
    // null = "the user has not touched this yet", which is distinct from an
    // explicitly cleared funnel — clearing must not immediately re-seed.
    const [steps, setSteps] = useState<Step[] | null>(null);
    const pageRows = Array.isArray(pages.payload) ? pages.payload : [];
    const eventRows = Array.isArray(events.payload) ? events.payload : [];
    const pageOptions = pageRows.map(p => ({ type: 'path', value: p.x }));
    const eventOptions = eventRows.map(p => ({ type: 'event', value: p.x }));

    const effectiveSteps = steps ?? defaultSteps(pageRows, eventRows);
    const isDefault = steps === null && effectiveSteps.length > 0;
    const setStepsFrom = (fn: (list: Step[]) => Step[]) => setSteps(fn(effectiveSteps));

    const ready = effectiveSteps.length >= 2;
    const funnel = useAnalyticsQuery<Listish<FunnelRow>>('report', 'funnel', scope, {
        body: { steps: effectiveSteps, window: 60 },
        enabled: ready,
    });

    const rows = readFunnel(funnel.payload);
    const top = rows[0]?.visitors || 0;
    const bottom = rows.length ? rows[rows.length - 1].visitors : 0;
    const conversion = top > 0 ? (bottom / top) * 100 : null;

    const addStep = (raw: string) => {
        if (!raw) return;
        const [type, ...rest] = raw.split(':');
        setStepsFrom(s => [...s, { type, value: rest.join(':') }]);
    };

    return (
        <div className="flex flex-col gap-4">
            <Card title={t('cms_site.analytics.behavior.funnel_build', 'Build a funnel')} icon={Filter} action={
                isDefault ? (
                    <span className={META}>
                        {t('cms_site.analytics.behavior.funnel_suggested', 'suggested — edit the steps to make it yours')}
                    </span>
                ) : null
            }>
                <div className="flex flex-col gap-2">
                    {effectiveSteps.map((s, i) => (
                        <div key={i} className="flex items-center gap-2 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] py-1 pl-3 pr-1">
                            <span className={cx('inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-[var(--ui-bg-surface)] font-semibold text-[var(--ui-text)] ring-2', TEXT_XS)} style={{ '--tw-ring-color': paletteAt(i) } as React.CSSProperties}>{i + 1}</span>
                            <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{s.type}</span>
                            <span className={cx('min-w-0 flex-1 break-words text-[var(--ui-text)]', TEXT_MD)}>{s.value}</span>
                            <IconButton icon={X} size="sm" onClick={() => setStepsFrom(list => list.filter((_, j) => j !== i))}
                                label={t('cms_site.analytics.behavior.remove_step', 'Remove step {n}', { n: i + 1 })} />
                        </div>
                    ))}

                    <div className="flex flex-wrap items-center gap-2">
                        <Plus className="size-4 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                        <Select
                            value=""
                            onChange={(e) => { addStep(e.target.value); e.target.value = ''; }}
                            aria-label={t('cms_site.analytics.behavior.add_step', 'Add a step…')}
                            wrapperClassName="w-[260px] max-w-full"
                        >
                            <option value="">{t('cms_site.analytics.behavior.add_step', 'Add a step…')}</option>
                            {pageOptions.length > 0 && (
                                <optgroup label={t('cms_site.analytics.behavior.group_pages', 'Pages')}>
                                    {pageOptions.map((o, i) => <option key={`p${i}`} value={`path:${o.value}`}>{o.value}</option>)}
                                </optgroup>
                            )}
                            {eventOptions.length > 0 && (
                                <optgroup label={t('cms_site.analytics.behavior.group_events', 'Events')}>
                                    {eventOptions.map((o, i) => <option key={`e${i}`} value={`event:${o.value}`}>{o.value}</option>)}
                                </optgroup>
                            )}
                        </Select>
                        {effectiveSteps.length > 0 && (
                            <Button variant="ghost" onClick={() => setSteps([])}>{t('cms_site.analytics.behavior.clear', 'Clear')}</Button>
                        )}
                    </div>
                    {!ready && (
                        <p className={HINT}>
                            {pageOptions.length < 2
                                ? t('cms_site.analytics.behavior.funnel_need_pages', 'Once visitors have seen at least two different pages, a funnel can be built here.')
                                : t('cms_site.analytics.behavior.funnel_need_steps', 'Pick at least two steps to see conversion and drop-off.')}
                        </p>
                    )}
                </div>
            </Card>

            {ready && (
                <Card title={t('cms_site.analytics.behavior.conversion', 'Conversion')} action={
                    conversion != null ? (
                        <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                            <strong className="text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] tabular-nums text-[var(--ui-text)]">{conversion.toFixed(1)}%</strong>
                            {' '}{t('cms_site.analytics.behavior.made_it', 'made it all the way through')}
                        </span>
                    ) : null
                }>
                    {funnel.loading ? <Skeleton height={200} />
                        : funnel.error ? <ErrorNote message={funnel.error} onRetry={funnel.reload} compact />
                        : rows.length === 0 ? <Empty text={t('cms_site.analytics.behavior.funnel_empty', 'No visitors completed this path in the selected period.')} />
                        : (
                            <div className="flex flex-col gap-3">
                                {rows.map((r, i) => {
                                    const pct = top > 0 ? Math.round((r.visitors / top) * 100) : 0;
                                    const prev = i > 0 ? rows[i - 1].visitors : null;
                                    const drop = prev ? prev - r.visitors : 0;
                                    return (
                                        <div key={i}>
                                            <div className="mb-1 flex justify-between gap-3">
                                                <span className={cx('min-w-0 break-words text-[var(--ui-text)]', TEXT_MD)}>
                                                    {i + 1}. {r.label || effectiveSteps[i]?.value}
                                                </span>
                                                <span className={cx('shrink-0 font-medium tabular-nums text-[var(--ui-text)]', TEXT_MD)}>
                                                    {fmt(r.visitors)} <span className="font-normal text-[var(--ui-text-muted)]">({pct}%)</span>
                                                </span>
                                            </div>
                                            <div className="h-[10px] overflow-hidden rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)]">
                                                <div className="h-full" style={{ width: `${pct}%`, background: paletteAt(i) }} />
                                            </div>
                                            {prev != null && drop > 0 && (
                                                <div className={cx('mt-1 text-[var(--ui-danger)]', TEXT_XS)}>
                                                    −{t('cms_site.analytics.behavior.dropped', '{n} dropped off here', { n: fmt(drop) })}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                </Card>
            )}
        </div>
    );
}

// ── Journeys ─────────────────────────────────────────────────────────

function JourneyPanel({ scope, onDrill }: JourneyPanelProps) {
    const { t } = useTranslation();
    const [depth, setDepth] = useState(3);
    const { payload, loading, error, reload } = useAnalyticsQuery<Listish<JourneyRow>>('report', 'journey', scope, {
        body: { steps: depth },
    });
    const journeys = readJourneys(payload);

    return (
        <Card title={t('cms_site.analytics.behavior.journeys', 'Common journeys')} icon={GitBranch} action={
            <Select value={depth} onChange={(e) => setDepth(Number(e.target.value))} aria-label={t('cms_site.analytics.behavior.journeys', 'Common journeys')} wrapperClassName="w-32">
                {[3, 4, 5, 6, 7].map(n => <option key={n} value={n}>{t('cms_site.analytics.behavior.steps_count', '{n} steps', { n })}</option>)}
            </Select>
        }>
            {loading ? <Skeleton height={220} />
                : error ? <ErrorNote message={error} onRetry={reload} compact />
                : journeys.length === 0 ? <Empty text={t('cms_site.analytics.behavior.journeys_empty', 'Not enough multi-page sessions in this period to build journeys.')} />
                : (
                    <div className="flex flex-col gap-2">
                        {journeys.slice(0, 15).map((j, i) => (
                            <div key={i} className="rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2">
                                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                                    {j.path.map((step, k) => (
                                        <React.Fragment key={k}>
                                            {k > 0 && <span aria-hidden="true" className={cx('text-[var(--ui-text-subtle)]', TEXT_SM)}>→</span>}
                                            <button
                                                onClick={() => step && onDrill('path', step)}
                                                type="button"
                                                className={cx('cursor-pointer rounded-[var(--ui-radius-sm)] bg-transparent p-0 text-left text-[var(--ui-text)] hover:underline', TEXT_MD, FOCUS_RING)}
                                            >{step || t('cms_site.analytics.behavior.exit', '(exit)')}</button>
                                        </React.Fragment>
                                    ))}
                                </div>
                                <span className={cx('font-medium tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}>{t('cms_site.analytics.behavior.sessions_count', '{n} sessions', { n: fmt(j.count) })}</span>
                            </div>
                        ))}
                    </div>
                )}
        </Card>
    );
}

// ── Retention ────────────────────────────────────────────────────────

function RetentionPanel({ scope }: RetentionPanelProps) {
    const { t } = useTranslation();
    const { payload, loading, error, reload } = useAnalyticsQuery<Listish<RetentionRow>>('report', 'retention', scope);
    const cohorts = readRetention(payload);
    const maxDay = Math.min(10, Math.max(0, ...cohorts.flatMap(c => [...c.days.keys()])));

    if (loading) return <Card title={t('cms_site.analytics.behavior.retention', 'Retention')}><Skeleton height={240} /></Card>;
    if (error) return <Card title={t('cms_site.analytics.behavior.retention', 'Retention')}><ErrorNote message={error} onRetry={reload} compact /></Card>;
    if (!cohorts.length) {
        return <Card title={t('cms_site.analytics.behavior.retention', 'Retention')} icon={Repeat}><Empty text={t('cms_site.analytics.behavior.retention_empty', 'No returning-visitor data for this period yet.')} /></Card>;
    }

    return (
        <Card title={t('cms_site.analytics.behavior.retention', 'Retention')} icon={Repeat}>
            <div className="overflow-x-auto">
                <table className={cx('[border-collapse:separate] [border-spacing:2px]', TEXT_MD)}>
                    <thead>
                        <tr>
                            <th className={cx('px-2 py-1 text-left font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>{t('cms_site.analytics.behavior.cohort', 'Cohort')}</th>
                            <th className={cx('px-2 py-1 text-right font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>{t('cms_site.analytics.behavior.visitors', 'Visitors')}</th>
                            {Array.from({ length: maxDay + 1 }, (_, d) => (
                                <th key={d} className={cx('min-w-[48px] px-2 py-1 font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>D{d}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {cohorts.slice(0, 14).map(c => (
                            <tr key={c.cohort}>
                                <td className="whitespace-nowrap px-2 py-1 text-[var(--ui-text)]">
                                    {String(c.cohort).slice(0, 10)}
                                </td>
                                <td className="px-2 py-1 text-right tabular-nums text-[var(--ui-text-muted)]">{fmt(c.visitors)}</td>
                                {Array.from({ length: maxDay + 1 }, (_, d) => {
                                    const pct = c.days.get(d);
                                    const heat = pct == null ? 0 : Math.max(0, Math.min(1, pct / 100));
                                    return (
                                        <td key={d} title={pct == null ? '' : `${Math.round(pct)}%`}
                                            className={`rounded-[var(--ui-radius-sm)] px-2 py-1 text-center font-medium tabular-nums ${pct == null ? 'text-[var(--ui-text-subtle)]' : heat > 0.45 ? 'text-white' : 'text-[var(--ui-text)]'}`}
                                            style={pct == null ? undefined : { background: tint('var(--chart-1)', Math.round(12 + heat * 75)) }}>
                                            {pct == null ? '·' : `${Math.round(pct)}%`}
                                        </td>
                                    );
                                })}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </Card>
    );
}

// ── Goals ────────────────────────────────────────────────────────────

function GoalsPanel({ scope }: GoalsPanelProps) {
    const { t } = useTranslation();
    const [goal, setGoal] = useState<{ type: string; value: string; } | null>(null);
    const pages = useAnalyticsQuery<XYRow[]>('query', 'metrics', scope, { params: { type: 'path', limit: 20 } });
    const events = useAnalyticsQuery<XYRow[]>('query', 'metrics', scope, { params: { type: 'event', limit: 20 } });

    const result = useAnalyticsQuery<GoalPayload>('report', 'goal', scope, {
        body: goal ? { type: goal.type, value: goal.value } : undefined,
        enabled: !!goal,
    });

    const options = [
        ...(Array.isArray(pages.payload) ? pages.payload : []).map(p => ({ type: 'path', value: p.x })),
        ...(Array.isArray(events.payload) ? events.payload : []).map(p => ({ type: 'event', value: p.x })),
    ];

    // Umami answers { num, total }: num = visitors who reached the goal,
    // total = visitors in the period. Reading `count` first — a key that does
    // not exist — fell through to `total` and printed the DENOMINATOR as the
    // conversion count, so every goal looked like it converted everyone.
    const raw = result.payload;
    const reached = raw && typeof raw === 'object' && raw.num != null ? Number(raw.num)
        : typeof raw === 'number' ? raw
        : null;
    const audience = raw && typeof raw === 'object' && raw.total != null ? Number(raw.total) : null;
    const rate = reached != null && audience ? (reached / audience) * 100 : null;

    return (
        <Card title={t('cms_site.analytics.behavior.goal_title', 'Goal conversion')} icon={Target}>
            <div className="flex flex-col gap-3">
                <Select
                    aria-label={t('cms_site.analytics.behavior.goal_title', 'Goal conversion')}
                    wrapperClassName="w-[340px] max-w-full"
                    value={goal ? `${goal.type}:${goal.value}` : ''}
                    onChange={(e) => {
                        const v = e.target.value;
                        if (!v) return setGoal(null);
                        const [type, ...rest] = v.split(':');
                        setGoal({ type, value: rest.join(':') });
                    }}
                >
                    <option value="">{t('cms_site.analytics.behavior.goal_choose', 'Choose a page or event as the goal…')}</option>
                    {options.map((o, i) => (
                        <option key={i} value={`${o.type}:${o.value}`}>{o.type}: {o.value}</option>
                    ))}
                </Select>

                {!goal ? <Empty text={t('cms_site.analytics.behavior.goal_pick', 'Pick a goal to see how many visitors reached it.')} />
                    : result.loading ? <Skeleton height={80} />
                    : result.error ? <ErrorNote message={result.error} onRetry={result.reload} compact />
                    : (
                        <div>
                            <div className="flex flex-wrap items-baseline gap-2">
                                <span className="text-[length:var(--ui-text-2xl)] font-semibold leading-[var(--ui-leading-2xl)] tabular-nums text-[var(--ui-text)]">
                                    {reached == null ? '—' : fmt(reached)}
                                </span>
                                {rate != null && (
                                    <span className={cx('font-medium text-[var(--ui-text-muted)]', TEXT_MD)}>
                                        {t('cms_site.analytics.behavior.goal_rate', '{rate}% of {total}', { rate: rate.toFixed(1), total: fmt(audience ?? 0) })}
                                    </span>
                                )}
                            </div>
                            <div className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {goal.type === 'event'
                                    ? t('cms_site.analytics.behavior.goal_reached_event', 'visitors reached the event “{value}”', { value: goal.value })
                                    : t('cms_site.analytics.behavior.goal_reached_page', 'visitors reached the page “{value}”', { value: goal.value })}
                            </div>
                        </div>
                    )}
            </div>
        </Card>
    );
}
