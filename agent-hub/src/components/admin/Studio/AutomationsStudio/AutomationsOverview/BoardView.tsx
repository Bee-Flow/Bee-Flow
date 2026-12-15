import { Folder } from 'lucide-react';
import { TRIGGER_ICONS } from '@/components/automation/Builder/flow/triggerIcons';
import { StateMark } from '../OverviewBits';
import { Card } from '../OverviewCards';
import { useTranslation } from '@/hooks/useTranslation';
import type { BoardViewProps } from '../AutomationsOverview.types';
import { CardBatch } from './OverviewPages';
import { COLUMN } from './AutomationsOverview.helpers';

function LaneMark({ groupBy, id }: { groupBy: string; id: string }) {
    if (groupBy === 'status') return <StateMark state={id} />;
    const Icon = groupBy === 'folder' ? Folder : TRIGGER_ICONS[id] || TRIGGER_ICONS.fallback;
    return <Icon size={16} aria-hidden="true" className="shrink-0 text-[var(--type-trigger)]" />;
}

export function BoardView({ lanes, groupBy, rowProps, activeRunIds, batches }: BoardViewProps) {
    const { t } = useTranslation();
    // In a status board the lane already says Live / Paused / Draft; a chip
    // repeating it on every tile is noise.
    const hideLifecycle = groupBy === 'status';
    return (
        // Lanes share the width between 16.5rem and 32rem: three status lanes
        // fill a laptop, stay readable on an ultrawide, and a board with many
        // folder lanes scrolls sideways rather than squeezing them.
        <div className={`${COLUMN} h-full flex gap-3 p-4 @[55rem]/overview:px-6 @[55rem]/overview:py-5 overflow-x-auto`} data-testid="automations-overview-board" data-board-scroll="">
            {lanes?.map(lane => (
                <section
                    key={lane.id}
                    data-testid="automations-overview-lane"
                    data-lane={lane.id}
                    aria-label={lane.label}
                    className="flex-1 min-w-[16.5rem] max-w-[32rem] flex flex-col min-h-0 rounded-2xl bg-[var(--bg-tertiary)]/70 border border-[var(--border-default)]"
                >
                    <header className="flex items-center gap-2 px-4 py-3 text-[var(--text-primary)]">
                        <LaneMark groupBy={groupBy} id={lane.id} />
                        <h2 className="truncate m-0 text-sm font-semibold" title={lane.label}>{lane.label}</h2>
                        <span className="rounded-full bg-[var(--bg-card)] border border-[var(--border-default)] min-w-6 px-1.5 leading-5 text-center text-xs tabular-nums text-[var(--text-secondary)]">
                            {lane.rows.length}
                        </span>
                    </header>
                    <div data-lane-scroll={lane.id} className="flex-1 min-h-0 overflow-y-auto px-2.5 pb-2.5 space-y-2.5">
                        {lane.rows.length === 0
                            ? <p className="rounded-xl border border-dashed border-[var(--border-default)] text-[13px] text-[var(--text-secondary)] px-2 py-6 m-0 text-center">{t('studio_misc.overview.nothing_here', 'Nothing here')}</p>
                            : (
                                <CardBatch batches={batches} section={`board:${groupBy}:${lane.id}`} rows={lane.rows}>
                                    {visible => visible.map(a => <Card key={a.id} automation={a} props={rowProps?.(a)} liveRunning={!!activeRunIds?.has?.(a.id)} compact hideLifecycle={hideLifecycle} />)}
                                </CardBatch>
                            )}
                    </div>
                </section>
            ))}
        </div>
    );
}
