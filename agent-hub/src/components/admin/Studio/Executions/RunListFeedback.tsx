import { useEffect, useRef } from 'react';
import { History, ListRestart, FlaskConical } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { SECONDARY_DEFAULTS, type RunLogFilters } from './RunLogFilterControls';

const ACTION = 'inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] transition';

interface EmptyRunsProps {
    scope: string;
    filters: RunLogFilters;
    setFilters: (update: (prev: RunLogFilters) => RunLogFilters) => void;
}

/** State the filter that can hide runs, without assuming that older rows exist. */
export function EmptyRuns({ scope, filters, setFilters }: EmptyRunsProps) {
    const { t } = useTranslation();
    const limited = filters.range && filters.range !== 'all';
    const liveOnly = scope !== 'step' && filters.mode === 'live';
    const narrowed = (filters.status && filters.status !== 'all') || filters.trigger
        || (scope === 'global' && filters.automationId) || (scope !== 'step' && filters.mode === 'dry_run');
    const change = (patch: Partial<RunLogFilters>) => setFilters(prev => ({ ...prev, ...patch }));
    const message = () => {
        if (narrowed) return t('runs.tab.empty', 'No runs match these filters.');
        if (liveOnly) return t('automation_library.empty_live', 'No live runs found.');
        if (limited) return t('studio_misc.runtable.empty_range', 'No runs in this time range.');
        if (scope === 'step') return t('studio_misc.runtable.empty_step', 'No runs yet. Test this Step or call it from an automation to see its runs.');
        if (scope === 'automation') return t('studio_misc.runtable.empty_automation', 'No runs yet. Run the automation to see what happened here, step by step.');
        return t('automation_library.empty_runs', 'No runs yet.');
    };
    return (
        <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
            <History aria-hidden size={24} className="text-[var(--text-secondary)]" />
            <p role="status" className="m-0 text-sm text-[var(--text-primary)]">{message()}</p>
            <div className="flex flex-wrap justify-center gap-2">
                {narrowed && (
                    <button type="button" className={ACTION} onClick={() => change({ ...SECONDARY_DEFAULTS, status: 'all' })}>
                        <ListRestart aria-hidden size={14} />
                        {t('runs.log.clear_filters', 'Clear filters')}
                    </button>
                )}
                {limited && (
                    <button type="button" className={ACTION} onClick={() => change({ range: 'all' })}>
                        {t('studio_misc.runtable.show_all_time', 'Show all time')}
                    </button>
                )}
                {liveOnly && (
                    <button type="button" className={ACTION} onClick={() => change({ mode: 'dry_run' })}>
                        <FlaskConical aria-hidden size={14} />
                        {t('runs.tab.show_tests', 'Show test runs')}
                    </button>
                )}
            </div>
        </div>
    );
}

interface MoreRunsProps {
    loading: boolean;
    failed: boolean;
    onMore: () => void;
}

/** Keep the same cursor for a manual retry. Never loop on a failed page. */
export function MoreRuns({ loading, failed, onMore }: MoreRunsProps) {
    const { t } = useTranslation();
    const sentinel = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = sentinel.current;
        if (!el || failed || typeof IntersectionObserver === 'undefined') return;
        const io = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) onMore();
        }, { rootMargin: '200px' });
        io.observe(el);
        return () => io.disconnect();
    }, [failed, onMore]);
    return (
        <div ref={sentinel} className="flex flex-wrap items-center justify-center gap-2 py-4 px-3 text-center text-sm text-[var(--text-secondary)]">
            {failed && <span role="alert">{t('automation_library.older_failed', 'Could not load older runs.')}</span>}
            <button type="button" className={ACTION} onClick={onMore} disabled={loading}>
                {loading ? t('studio_misc.runtable.loading_more', 'Loading more…') : (
                    failed ? t('studio_misc.runtable.try_again', 'Try again') : t('automation_library.older_runs', 'Show older runs')
                )}
            </button>
        </div>
    );
}
