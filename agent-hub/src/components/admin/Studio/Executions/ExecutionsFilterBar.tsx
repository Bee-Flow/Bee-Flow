import { useId } from 'react';
import { RefreshCw } from 'lucide-react';
import { ClearFilters, FilterMenu, JumpBox, JumpButton, SECONDARY_DEFAULTS, SecondarySelects, narrowedWords } from './RunLogFilterControls';
import type { AutomationOption, RunLogFilters, SecondaryFilterProps } from './RunLogFilterControls';
import { runIdFromText } from './runLanguage';
import { useTranslation } from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import FilterPillsJs from '@/components/shared/FilterPills';
import type { PillTone } from '@/components/shared/FilterPills';

const FilterPills = FilterPillsJs;

type Facets = { status?: Record<string, number>; triggerKind?: Record<string, number> } | null | undefined;

export interface ExecutionsFilterBarProps {
    filters: RunLogFilters;
    setFilters: (update: (prev: RunLogFilters) => RunLogFilters) => void;
    facets?: Facets;
    liveState?: 'live' | 'polling' | 'paused' | string | null;
    onRefresh?: () => void;
    onOpenRunById?: ((runId: string) => void) | null;
    showAutomationPicker?: boolean;
    automationOptions?: AutomationOption[];
    showModePicker?: boolean;
}

const RANGES = [
    { key: '24h', label: '24h', titleKey: 'runs.tab.period_24h', title: 'Last 24 hours' },
    { key: '7d', label: '7d', titleKey: 'runs.tab.period_7d', title: 'Last 7 days' },
    { key: '30d', label: '30d', titleKey: 'runs.tab.period_30d', title: 'Last 30 days' },
    { key: 'all', label: 'All', labelKey: 'studio_misc.runfilter.all', titleKey: 'runs.tab.period_all', title: 'All time' },
];

function statusCount(facets: Facets, key: string): number | undefined {
    const s = facets?.status;
    if (!s) return undefined;
    if (key === 'all') return Object.values(s).reduce((a, b) => a + b, 0);
    if (key === 'running') return (s.running || 0) + (s.queued || 0);
    if (key === 'awaiting') return (s.awaiting_approval || 0) + (s.awaiting_confirm || 0) + (s.awaiting_form || 0) + (s.awaiting_time || 0) + (s.awaiting_callback || 0);
    return s[key] || 0;
}

/** The status pills, in the builder Runs tab's words; a tone only when there is something in it. */
function statusOptions(t: TranslateFn, facets: Facets) {
    const pill = (value: string, label: string, hotTone?: PillTone) => {
        const count = statusCount(facets, value);
        return { value, label, count, tone: hotTone && (count || 0) > 0 ? hotTone : 'neutral' };
    };
    return [
        pill('all', t('runs.tab.filter_all', 'All')),
        pill('success', t('runs.log.filter_finished', 'Finished')),
        pill('error', t('runs.tab.filter_failed', 'Failed'), 'error'),
        pill('running', t('runs.tab.filter_running', 'Running')),
        pill('awaiting', t('runs.tab.filter_waiting', 'Waiting for someone'), 'warning'),
        pill('cancelled', t('runs.log.filter_stopped', 'Stopped')),
    ];
}

function liveDotOf(t: TranslateFn, liveState: ExecutionsFilterBarProps['liveState']) {
    if (liveState === 'connecting') return { cls: 'bg-[var(--warning-ink)]', title: t('automation_library.connecting', 'Connecting to live updates…') };
    if (liveState === 'live') return { cls: 'bg-emerald-500 animate-pulse', title: t('runs.log.live_on', 'Live: new runs appear on their own') };
    if (liveState === 'polling') return { cls: 'bg-amber-500', title: t('runs.log.live_polling', 'Checking every 5 seconds') };
    if (liveState === 'paused') return { cls: 'bg-[var(--text-tertiary)]', title: t('runs.log.live_paused', 'Not updating by itself: refresh to see new runs') };
    return null;
}

function RefreshRuns({ liveState, onRefresh }: Pick<ExecutionsFilterBarProps, 'liveState' | 'onRefresh'>) {
    const { t } = useTranslation();
    const liveDotId = useId();
    const liveDot = liveDotOf(t, liveState);
    const refresh = t('runs.log.refresh', 'Refresh');
    return (
        <>
            <button
                type="button"
                onClick={onRefresh}
                aria-label={refresh}
                aria-describedby={liveDot ? liveDotId : undefined}
                title={liveDot ? liveDot.title : refresh}
                className="ml-auto shrink-0 inline-flex min-h-9 min-w-9 border border-[var(--border-default)] justify-center items-center gap-1.5 px-2 py-1 rounded-lg text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] transition"
            >
                <RefreshCw size={15} aria-hidden />
                <span className="hidden @[62rem]/runlog:inline">{refresh}</span>
                {liveDot && <span className={`w-1.5 h-1.5 rounded-full ${liveDot.cls}`} />}
            </button>
            {liveDot && <span id={liveDotId} className="sr-only" role="status">{liveDot.title}</span>}
        </>
    );
}

/** Group the status and period together. A second row keeps the run
 * link, secondary filters and refresh action together on laptops. */
export default function ExecutionsFilterBar({
    filters, setFilters, facets, liveState = null, onRefresh,
    onOpenRunById = null, showAutomationPicker = false, automationOptions = [],
    showModePicker = true,
}: ExecutionsFilterBarProps) {
    const { t } = useTranslation();
    const set = (patch: Partial<RunLogFilters>) => setFilters(prev => ({ ...prev, ...patch }));
    const secondary: SecondaryFilterProps = {
        filters, set, showModePicker, showAutomationPicker, automationOptions,
        triggerKinds: Array.from(new Set([...Object.keys(facets?.triggerKind || {}), ...(filters.trigger ? [filters.trigger] : [])])).sort(),
    };
    const narrowed = narrowedWords(t, secondary).length > 0;
    return (
        <div className="flex-shrink-0 border-b border-[var(--border-default)]" data-testid="executions-filter-bar">
            <div className="mx-auto max-w-[110rem] flex flex-wrap items-center justify-between gap-2 px-4 pt-3 pb-2">
                <FilterPills
                    value={filters.status}
                    onChange={(status: string) => set({ status })}
                    options={statusOptions(t, facets)}
                    ariaLabel={t('runs.tab.filter_label', 'Show runs')}
                    className="[&>button]:min-h-8 [&>button]:text-xs [&>button]:tabular-nums"
                    testId="executions-status"
                />
                <div className="inline-flex shrink-0 items-center gap-0.5 p-0.5 rounded-lg bg-[var(--bg-tertiary)]" role="group" aria-label={t('runs.tab.period_label', 'Period')}>
                    {RANGES.map(r => (
                        <button
                            key={r.key}
                            type="button"
                            onClick={() => set({ range: r.key })}
                            aria-pressed={filters.range === r.key}
                            title={t(r.titleKey, r.title)}
                            className={`min-h-7 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                                filters.range === r.key
                                    ? 'bg-[var(--bg-card)] shadow-sm text-[var(--text-primary)]'
                                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]'
                            }`}
                        >
                            {r.labelKey ? t(r.labelKey, r.label) : r.label}
                        </button>
                    ))}
                </div>
            </div>
            <div className="mx-auto max-w-[110rem] flex items-center gap-2 px-4 pb-3">
                {onOpenRunById && (
                    <>
                        <div className="hidden @[36rem]/runlog:block min-w-0 grow">
                            <JumpBox onJump={onOpenRunById} runIdFromText={runIdFromText} />
                        </div>
                        <div className="@[36rem]/runlog:hidden">
                            <JumpButton onJump={onOpenRunById} runIdFromText={runIdFromText} />
                        </div>
                    </>
                )}
                <div className="hidden @[52rem]/runlog:flex min-w-0 items-center gap-2">
                    <SecondarySelects p={secondary} />
                    {narrowed && <ClearFilters label={t('runs.log.clear', 'Clear')} onClear={() => set(SECONDARY_DEFAULTS)} />}
                </div>
                <div className="flex min-w-0 @[52rem]/runlog:hidden">
                    <FilterMenu p={secondary} />
                </div>
                <RefreshRuns onRefresh={onRefresh} liveState={liveState} />
            </div>

            {/* The server clamps facet counting to 720h: with "All" picked the
                pills' numbers are honest only with this line. */}
            {filters.range === 'all' && (
                <div className="mx-auto max-w-[110rem] px-4 pb-1.5 -mt-1 text-xs text-[var(--text-secondary)]">
                    {t('runs.log.counts_30d', 'Counts cover the last 30 days.')}
                </div>
            )}
        </div>
    );
}
