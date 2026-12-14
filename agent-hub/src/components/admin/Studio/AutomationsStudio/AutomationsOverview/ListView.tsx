import { ArrowDown, ArrowUp } from 'lucide-react';
import { flowSummaryOf, triggerTextOf } from '../overviewModel';
import { RunHistory, StatusBadge, TriggerTile, titleOf, useRowMenu } from '../OverviewBits';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { useTranslation } from '@/hooks/useTranslation';
import { STATUS_TOKENS } from '@/components/shared/statusTokens';
import type { SortHeadProps, ListViewProps, NameCellProps, ListRowProps } from '../AutomationsOverview.types';
import { COLUMN, LIST_GRID, WITH_TRIGGER, WITH_NEXT_RUN, WITH_UPDATED, COL_SORT, ASC_SORTS } from './AutomationsOverview.helpers';

function SortHead({ col, sort, reverse, onSort, className = '', children }: SortHeadProps) {
    const key = COL_SORT[col];
    const active = sort === key;
    const asc = ASC_SORTS.has(key) !== !!reverse;
    const Arrow = asc ? ArrowUp : ArrowDown;
    return (
        <span role="columnheader" aria-sort={active ? (asc ? 'ascending' : 'descending') : undefined} className={className}>
            <button
                type="button"
                onClick={() => onSort(key)}
                className={`inline-flex items-center gap-1 min-h-9 text-left font-semibold hover:text-[var(--text-primary)] transition ${active ? 'text-[var(--text-primary)]' : ''}`}
            >
                {children}
                {active && <Arrow size={14} aria-hidden="true" />}
            </button>
        </span>
    );
}

export function ListView({ rows, rowProps, activeRunIds, sort, onSort, reverse }: ListViewProps) {
    const { t } = useTranslation();
    const sorting = { sort, onSort, reverse };
    return (
        <div role="table" aria-label={t('studio_misc.overview.col_automations', 'Automations')} className={COLUMN}>
            <div
                role="row"
                className={`${LIST_GRID} @max-[38rem]/overview:hidden gap-3 items-center px-4 @[55rem]/overview:px-6 py-1 border-b border-[var(--border-default)] text-xs font-semibold text-[var(--text-secondary)] sticky top-0 bg-[var(--bg-primary)] z-[1]`}
            >
                <SortHead col="name" {...sorting}>{t('studio_misc.overview.col_automation', 'Automation')}</SortHead>
                <span role="columnheader" className={WITH_TRIGGER}>{t('studio_misc.overview.col_trigger', 'Trigger')}</span>
                <SortHead col="status" {...sorting}>{t('studio_misc.overview.col_status', 'Status')}</SortHead>
                <SortHead col="lastRun" {...sorting}>{t('studio_misc.overview.col_last_run', 'Last run')}</SortHead>
                <SortHead col="nextRun" {...sorting} className={WITH_NEXT_RUN}>{t('studio_misc.overview.col_next_run', 'Next run')}</SortHead>
                <SortHead col="updated" {...sorting} className={WITH_UPDATED}>{t('automations.overview.colUpdated', 'Updated')}</SortHead>
                <span role="columnheader" aria-label={t('studio_misc.overview.more_options', 'More options')} />
            </div>
            {rows.map(a => <ListRow key={a.id} automation={a} props={rowProps?.(a)} liveRunning={!!activeRunIds?.has?.(a.id)} />)}
        </div>
    );
}

function NameCell({ automation: a, liveRunning, onSelect }: NameCellProps) {
    const { t } = useTranslation();
    const title = titleOf(a, t);
    const description = (a.description || '').trim();
    // No description: say what the flow does instead (trigger → first steps).
    const secondLine = description || flowSummaryOf(a, t);
    return (
        <button type="button" data-overview-action="open" onClick={onSelect} className="scroll-mt-14 w-full text-left min-w-0 flex items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]">
            <span aria-hidden="true"><TriggerTile automation={a} size="lg" /></span>
            <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                <span className="min-w-0 flex items-center gap-2">
                    <span className="text-sm font-semibold truncate text-[var(--text-primary)]" title={title}>{title}</span>
                    {liveRunning && <span className={`h-1.5 w-1.5 rounded-full animate-pulse ${STATUS_TOKENS.running.solid} bg-current shrink-0`} aria-hidden="true" />}
                </span>
                <span className="min-w-0 text-xs text-[var(--text-secondary)] truncate" title={secondLine}>
                    {secondLine}
                </span>
            </span>
        </button>
    );
}

function ListRow({ automation: a, props, liveRunning }: ListRowProps) {
    const { t } = useTranslation();
    const format = useLocaleFormat();
    const { onContextMenu, kebab, menu } = useRowMenu(props);
    const nextRun = a.isActive ? format.dateTime(a.nextRunAt) : '';
    const trigger = triggerTextOf(a, t);
    const updated = a.updatedAt || a.createdAt;
    return (
        <div
            role="row"
            data-testid="automations-overview-row"
            data-automation-id={a.id}
            onContextMenu={onContextMenu}
            className={`${LIST_GRID} gap-x-3 items-center px-4 @[55rem]/overview:px-6 py-2.5 border-b border-[var(--border-default)] transition ${
                props?.selected ? 'bg-[var(--bg-tertiary)]' : 'hover:bg-[var(--bg-tertiary)]/50'
            }`}
        >
            <span role="cell" className="min-w-0 col-span-2 @[38rem]/overview:col-span-1">
                <NameCell automation={a} liveRunning={liveRunning} onSelect={props?.onSelect} />
            </span>
            <span role="cell" className={`text-xs text-[var(--text-secondary)] truncate ${WITH_TRIGGER}`} title={trigger}>{trigger}</span>
            <span role="cell"><StatusBadge automation={a} /></span>
            <span role="cell" className="flex min-w-0">
                <RunHistory automation={a} liveRunning={liveRunning} onOpenRuns={props?.onOpenRuns} />
            </span>
            <span role="cell" title={nextRun} className={`text-xs truncate text-[var(--text-secondary)] ${WITH_NEXT_RUN}`}>{nextRun || '—'}</span>
            <span role="cell" title={format.dateTime(updated)} className={`text-xs truncate text-[var(--text-secondary)] ${WITH_UPDATED}`}>
                {format.relative(updated) || '—'}
            </span>
            <span role="cell" className="flex justify-end @max-[38rem]/overview:col-start-3 @max-[38rem]/overview:row-start-1">{kebab}</span>
            {menu}
        </div>
    );
}
