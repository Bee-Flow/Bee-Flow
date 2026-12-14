import { ChevronRight, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';

/**
 * The line above a chart of a report: the way down a drill ("All › 2026 › March", each step a way
 * back), and the filter a click on this chart put on the other visuals, with a way to remove it.
 */

export interface Crumb { label: string }

export default function DrillBreadcrumb({ crumbs, onBack, filter, onClearFilter }: {
    crumbs: Crumb[];
    onBack: (depth: number) => void;
    filter: { name: string; value: string } | null;
    onClearFilter: () => void;
}) {
    const { t } = useTranslation();
    if (!crumbs.length && !filter) return null;
    return (
        <div className="mb-1 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-[var(--text-secondary)] bfa-chart__crumbs" data-app-drill-crumbs="">
            {crumbs.length ? (
                <nav aria-label={t('studio_reports.drill.path', 'Drill path')} className="flex flex-wrap items-center gap-0.5">
                    <button type="button" className="rounded px-1 hover:text-[var(--text-primary)]" onClick={() => onBack(0)}>{t('studio_reports.drill.top', 'All')}</button>
                    {crumbs.map((c, i) => (
                        <span key={i} className="flex items-center gap-0.5">
                            <ChevronRight className="h-3 w-3 text-[var(--text-muted)]" aria-hidden="true" />
                            {i === crumbs.length - 1
                                ? <span className="px-1 font-medium text-[var(--text-primary)]" aria-current="location">{c.label}</span>
                                : <button type="button" className="rounded px-1 hover:text-[var(--text-primary)]" onClick={() => onBack(i + 1)}>{c.label}</button>}
                        </span>
                    ))}
                </nav>
            ) : null}
            {filter ? (
                <button type="button" className="ml-auto flex items-center gap-1 rounded border border-[var(--border-default)] px-1.5 py-0.5 hover:text-[var(--text-primary)]" onClick={onClearFilter} aria-label={t('studio_reports.menu.remove_filter', 'Stop filtering the other visuals by {name}', { name: filter.name })}>
                    <span className="truncate">{t('studio_reports.menu.filtering_by', 'Filtering by {name}: {value}', filter)}</span>
                    <X className="h-3 w-3" aria-hidden="true" />
                </button>
            ) : null}
        </div>
    );
}
