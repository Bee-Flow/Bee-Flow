import { useCallback, useMemo } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_MD } from '@/ui/cx';
import { formatDuration } from '../lib/format';
import { matchViewerSpeaker } from '../lib/insightsData';
import { buildInsightsModel } from '../lib/insightsMetrics';
import { buildSpeakerColorMap, speakerColor } from '../lib/playerData';
import FlowTab from './insights/FlowTab';
import FollowUpTab from './insights/FollowUpTab';
import { FlowEssentials, FollowUpEssentials, PeopleEssentials, TopicsEssentials } from './insights/InsightCards';
import InsightCard from './insights/InsightCard';
import type { InsightsModel, SeekFn } from './insights/insights.types';
import OverviewTab from './insights/OverviewTab';
import PeopleTab from './insights/PeopleTab';
import { StatChip } from './insights/primitives';
import TopicsTab from './insights/TopicsTab';
import type { MeetingNote } from './meetingDetailTypes';
import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * The Insights tab (redesign of 2026-11-28): the three headline numbers as one quiet row, then a grid of cards
 * (2 columns from 1280 px, 3 from 1800 px): Overview, People, Follow-up, Topics, Flow. A card shows the essentials;
 * its "Details" opens everything the old sub-tab showed. A card with nothing to say is not drawn.
 *
 * Privacy model ("own stats first + org toggle"): the viewer's own row floats to the top, and when the org
 * disables per-person stats (`perPersonEnabled === false`) buildInsightsModel never builds the attributed
 * sections at all, so no rendering path can leak them.
 */
interface InsightsPanelProps {
    meeting: MeetingNote;
    onSeek: SeekFn;
    viewerName?: string;
    perPersonEnabled?: boolean;
}

const HIGHLIGHTS_SHOWN = 3;

export default function InsightsPanel({ meeting, onSeek, viewerName = '', perPersonEnabled = true }: InsightsPanelProps) {
    const { t } = useTranslation();
    const model = useMemo(
        () => buildInsightsModel(meeting, { perPersonEnabled }),
        [meeting, perPersonEnabled],
    );
    const colorMap = useMemo(() => buildSpeakerColorMap(meeting?.speakers as Array<{ id: string; speakingSeconds?: number }>), [meeting?.speakers]);
    const colorFor = useCallback((id: string) => speakerColor(colorMap, id), [colorMap]);
    const viewerSpeakerId = useMemo(
        () => matchViewerSpeaker(meeting?.speakers as Array<{ id?: string | number | null }> | undefined, viewerName),
        [meeting?.speakers, viewerName],
    );

    if (!model) {
        return (
            <section aria-label={t('meeting_notes.insights', 'Insights')}>
                <p className="text-sm text-[var(--ui-text-muted)]">
                    {t('meeting_notes.insights_empty', 'Not enough data for insights on this meeting.')}
                </p>
            </section>
        );
    }

    return (
        <section className="flex flex-col gap-4" aria-label={t('meeting_notes.insights', 'Insights')}>
            <StatRow model={model} t={t} />
            <div className="grid grid-cols-1 items-start gap-4 min-[1280px]:grid-cols-2 min-[1800px]:grid-cols-3">
                <InsightCards model={model} t={t} onSeek={onSeek} colorFor={colorFor} viewerSpeakerId={viewerSpeakerId} />
            </div>
            {!perPersonEnabled && (
                <p className="text-xs text-[var(--ui-text-muted)]">
                    {t('meeting_notes.insights_per_person_off', 'Per-person statistics are disabled by your organization.')}
                </p>
            )}
        </section>
    );
}

interface ModelProps { model: InsightsModel; t: TranslateFn }

/** Balance, interactivity and silence: one quiet row, each with a tooltip that says what it measures. */
function StatRow({ model, t }: ModelProps) {
    return (
        <div className={cx('flex flex-wrap items-baseline gap-x-8 gap-y-1', TEXT_MD)} data-testid="insights-stats">
            <StatChip
                label={t('meeting_notes.insights_balance', 'Balance')}
                value={`${Math.round(model.talk.balance * 100)}%`}
                hint={t('meeting_notes.insights_balance_hint', 'How evenly the speaking time was shared')}
            />
            <StatChip
                label={t('meeting_notes.insights_interactivity', 'Interactivity')}
                value={model.interactivity ? `${model.interactivity.score}/10` : '—'}
                hint={t('meeting_notes.insights_interactivity_hint', 'How often the conversation changed hands')}
            />
            <StatChip
                label={t('meeting_notes.insights_silence', 'Silence')}
                value={formatDuration(model.talk.silenceSeconds)}
                hint={t('meeting_notes.insights_silence_hint', 'Recording time when nobody spoke')}
            />
        </div>
    );
}

interface CardsProps extends ModelProps {
    onSeek: SeekFn;
    colorFor: (id: string) => string;
    viewerSpeakerId: string | null | undefined;
}

/** The cards that have something to show: a sub-tab that was disabled in the old strip is simply not drawn. */
function InsightCards({ model, t, onSeek, colorFor, viewerSpeakerId }: CardsProps) {
    const hasTopics = model.topics.blocks.length > 0 || model.topics.tags.length > 0;
    const f = model.followUp;
    const hasFollowUp = !!(f.total || f.decisions || f.openQuestions.length);
    const hasFlow = !!(model.flow.monologue || model.flow.deadAir.length || model.flow.airtime?.length || model.flow.handoffs?.length
        || (model.interactivity && model.interactivity.windows.length > 1));
    const highlights = model.overview?.length ?? 0;
    return (
        <>
            {highlights > 0 && (
                <InsightCard
                    title={t('meeting_notes.insights_tab_overview', 'Overview')} testId="insights-card-overview"
                    details={highlights > HIGHLIGHTS_SHOWN ? <OverviewTab model={model} onSeek={onSeek} t={t} /> : undefined}
                >
                    <OverviewTab model={model} onSeek={onSeek} t={t} limit={HIGHLIGHTS_SHOWN} />
                </InsightCard>
            )}
            {model.people && (
                <InsightCard
                    title={t('meeting_notes.insights_tab_people', 'People')} testId="insights-card-people"
                    details={<PeopleTab model={model} colorFor={colorFor} viewerSpeakerId={viewerSpeakerId} onSeek={onSeek} t={t} />}
                >
                    <PeopleEssentials model={model} t={t} colorFor={colorFor} viewerSpeakerId={viewerSpeakerId} />
                </InsightCard>
            )}
            {hasFollowUp && (
                <InsightCard
                    title={t('meeting_notes.insights_tab_followup', 'Follow-up')} testId="insights-card-followup"
                    details={<FollowUpTab model={model} onSeek={onSeek} t={t} />}
                >
                    <FollowUpEssentials model={model} t={t} />
                </InsightCard>
            )}
            {hasTopics && (
                <InsightCard
                    title={t('meeting_notes.insights_tab_topics', 'Topics')} testId="insights-card-topics"
                    details={<TopicsTab model={model} colorFor={colorFor} onSeek={onSeek} t={t} />}
                >
                    <TopicsEssentials model={model} t={t} onSeek={onSeek} />
                </InsightCard>
            )}
            {hasFlow && (
                <InsightCard
                    title={t('meeting_notes.insights_tab_flow', 'Flow')} testId="insights-card-flow"
                    details={<FlowTab model={model} colorFor={colorFor} onSeek={onSeek} t={t} />}
                >
                    <FlowEssentials model={model} t={t} onSeek={onSeek} />
                </InsightCard>
            )}
        </>
    );
}
