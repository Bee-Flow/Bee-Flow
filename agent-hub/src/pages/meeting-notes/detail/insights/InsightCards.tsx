import { formatDuration, formatSpeakerLabel } from '../../lib/format';
import { BarRow, EmptyState, MetricRow, Sparkline } from './primitives';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { InsightsModel, PersonStat, SeekFn } from './insights.types';

/**
 * The essentials each Insights card shows at a glance. The full table of the same subject (the old sub-tab) sits
 * behind the card's "Details": PeopleTab, FollowUpTab, TopicsTab, FlowTab, OverviewTab.
 */
interface EssentialsProps {
    model: InsightsModel;
    t: TranslateFn;
    onSeek?: SeekFn;
    colorFor?: (speakerId: string) => string;
    viewerSpeakerId?: string | null;
}

/** Talk-share bars, the viewer's own row first. */
export function PeopleEssentials({ model, t, colorFor, viewerSpeakerId }: EssentialsProps) {
    const rows = model.people?.rows ?? [];
    const ordered = viewerSpeakerId
        ? [...rows.filter((s: PersonStat) => s.speakerId === viewerSpeakerId), ...rows.filter((s: PersonStat) => s.speakerId !== viewerSpeakerId)]
        : rows;
    if (!ordered.length) return <EmptyState>{t('meeting_notes.insights_empty', 'Not enough data for insights on this meeting.')}</EmptyState>;
    return (
        <div className="flex flex-col gap-1.5" role="list" aria-label={t('meeting_notes.insights_talk_time', 'Talk time')}>
            {ordered.map((s: PersonStat) => (
                <div role="listitem" key={s.speakerId}>
                    <BarRow
                        label={formatSpeakerLabel(s.speakerId, t)}
                        fraction={s.share}
                        value={`${Math.round(s.share * 100)}%`}
                        color={colorFor?.(s.speakerId)}
                    />
                </div>
            ))}
        </div>
    );
}

/** Open / without an owner / with a deadline / per person / decisions per hour. */
export function FollowUpEssentials({ model, t }: EssentialsProps) {
    const f = model.followUp;
    return (
        <div className="flex flex-col gap-1">
            {f.total > 0 && (
                <>
                    <MetricRow label={t('meeting_notes.insights_actions_open', 'Open')} value={`${f.open} / ${f.total}`} />
                    <MetricRow
                        label={t('meeting_notes.insights_actions_unassigned', 'Without an owner')}
                        value={f.unassigned}
                        flagged={f.unassigned > 0}
                        title={t('meeting_notes.insights_actions_unassigned_hint', 'Nobody was named for these — they usually stall')}
                    />
                    <MetricRow label={t('meeting_notes.insights_actions_with_due', 'With a deadline')} value={`${f.withDue} / ${f.total}`} />
                </>
            )}
            {f.byAssignee?.slice(0, 3).map((row) => (
                <MetricRow key={row.assignee} label={row.assignee} value={`${row.open} / ${row.total}`} flagged={row.overdue > 0} title={t('meeting_notes.insights_workload', 'Per person')} />
            ))}
            {f.decisions > 0 && (
                <MetricRow
                    label={t('meeting_notes.insights_decisions_made', 'Decisions made')}
                    detail={t('meeting_notes.insights_per_hour', '{n}/hour').replace('{n}', f.decisionsPerHour.toFixed(1))}
                    value={f.decisions}
                />
            )}
            {f.openQuestions.length > 0 && (
                <MetricRow label={t('meeting_notes.insights_open_questions', 'Left unanswered')} value={f.openQuestions.length} />
            )}
        </div>
    );
}

/** The three biggest topics by time. */
export function TopicsEssentials({ model, t, onSeek }: EssentialsProps) {
    const { top, blocks } = model.topics;
    if (!top.length) {
        return <MetricRow label={t('meeting_notes.insights_keywords', 'Keywords mentioned')} value={model.topics.tags.length} />;
    }
    return (
        <div className="flex flex-col gap-1.5">
            {top.slice(0, 3).map((topic) => {
                const block = blocks.find((b) => b.title === topic.title);
                return (
                    <BarRow
                        key={topic.title}
                        label={topic.title}
                        fraction={topic.share}
                        value={formatDuration(topic.seconds)}
                        onClick={block && onSeek ? () => onSeek(block.seconds) : undefined}
                        title={t('meeting_notes.insights_jump', 'Jump to this moment')}
                    />
                );
            })}
        </div>
    );
}

/** The rhythm of the conversation in one strip, and the share spent in long monologues. */
export function FlowEssentials({ model, t, onSeek }: EssentialsProps) {
    const { flow, interactivity } = model;
    return (
        <div className="flex flex-col gap-2">
            {interactivity && interactivity.windows.length > 1 && (
                <>
                    <Sparkline
                        points={interactivity.windows.map((w) => ({ start: w.start, value: w.switches }))}
                        ariaLabel={t('meeting_notes.insights_rhythm', 'Turn-taking rhythm')}
                        onSeek={onSeek}
                        formatTitle={(p) => `${formatDuration(p.start)} · ${p.value} ${t('meeting_notes.insights_switches', 'switches')}`}
                    />
                    <p className="text-[11px] text-[var(--ui-text-muted)]">
                        {interactivity.switches} {t('meeting_notes.insights_switches', 'switches')} · {interactivity.switchesPerMinute.toFixed(1)}/{t('meeting_notes.insights_per_minute', 'min')}
                    </p>
                </>
            )}
            {flow.monologue && (
                <MetricRow
                    label={t('meeting_notes.insights_monologue_share', 'Time in long monologues')}
                    value={`${Math.round(flow.monologue.ratio * 100)}%`}
                    title={t('meeting_notes.insights_monologue_hint', 'Share of the speaking time spent in uninterrupted stretches of 90 seconds or more')}
                />
            )}
            {flow.deadAir.length > 0 && (
                <MetricRow label={t('meeting_notes.insights_dead_air', 'Quiet stretches')} value={flow.deadAir.length} />
            )}
            {flow.handoffs && flow.handoffs.length > 0 && (
                <MetricRow
                    label={`${formatSpeakerLabel(flow.handoffs[0].from, t)} → ${formatSpeakerLabel(flow.handoffs[0].to, t)}`}
                    value={`${flow.handoffs[0].count}×`}
                    title={t('meeting_notes.insights_handoff_hint', 'Who most often speaks straight after whom')}
                />
            )}
        </div>
    );
}
