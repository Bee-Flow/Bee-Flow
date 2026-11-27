import React from 'react';
import useTranslation from '@/hooks/useTranslation';
import SummaryView from './SummaryView';
import ActionItemsList from './ActionItemsList';
import DecisionsQuestionsPanel from './DecisionsQuestionsPanel';
import ExtractedPanel from './ExtractedPanel';
import InsightsPanel from './InsightsPanel';
import TranscriptView from './TranscriptView';
import { TABS } from './meetingTabs';
import useMediaQuery from '../hooks/useMediaQuery';
import useContainerWidth from '@/components/shared/useContainerWidth';
import type { MeetingNote, MeetingActionItem } from './meetingDetailTypes';
import type { DestinationRecord } from '../lib/actionDestinations';
import type { RegenerateArg } from '@/api/transcriptionsApi.types';
import type { CustomTemplate, SummaryTemplates } from './summaryTemplates.types';
import type { PlayerSegment } from './player/player.types';
import type { UsageRow } from '@/hooks/useUsage';

/**
 * The body of the Notes and Transcript tabs (redesign 5.6).
 *
 *   notes       a reading column with the summary, and beside it the action
 *               items (with "Add to tasks") and the decisions. Nothing comes
 *               before the summary: no statistics, no audio warning.
 *   transcript  the transcript with the "pulled from this transcript" panel
 *               beside it, and the meeting statistics folded away at the
 *               bottom ("Meeting statistics").
 */
interface SummaryActionsLayoutProps {
    meeting: MeetingNote;
    tab?: string;
    onSeek: (tsOrSec: number | string) => void;
    onEditSpeakers: (() => void) | undefined;
    // Owner-only: without it the checkbox is drawn read-only.
    onToggleActionItem: ((itemId: string | undefined) => Promise<void>) | undefined;
    onEditActionItem: ((itemId: string | undefined, nextText: string) => Promise<void>) | undefined;
    onSetActionDestination: ((id: string | undefined, destination: DestinationRecord | null) => void) | undefined;
    onAddLineAction: ((item: MeetingActionItem | null) => Promise<boolean>) | undefined;
    onAddLineDecision: ((item: MeetingActionItem | null) => Promise<boolean>) | undefined;
    onRegenerateSummary: ((template: RegenerateArg) => Promise<void>) | undefined;
    regenerating: boolean;
    templates: SummaryTemplates | null;
    onNewTemplate: (() => void) | undefined;
    onEditTemplate: ((template: CustomTemplate) => void) | undefined;
    viewerName: string;
    perPersonInsights?: boolean;
    usage?: UsageRow[] | null;
    usageError?: string | null;
    usageUnchecked?: string[];
    currentUserId?: string | null;
    onNavigate?: ((href: string) => void) | null;
    /** "Add to tasks" in the Action items header (and first in each item's send menu). */
    onMakeTasks?: () => void;
    /** Items that already became a task, each shown as "In tasks" (see ActionItemsList). */
    taskLinks?: ReadonlyMap<string, string>;
    taskHref?: (taskId: string) => string;
    onOpenTask?: (taskId: string) => void;
}

// Below this pane width the summary and the actions stack: the actions track
// is 380px, and the summary needs at least as much to stay readable.
const STACK_BELOW_PX = 720;

export default function SummaryActionsLayout({
    meeting,
    tab = TABS.NOTES,
    onSeek,
    onEditSpeakers,
    onToggleActionItem,
    onEditActionItem,
    onSetActionDestination,
    onAddLineAction,
    onAddLineDecision,
    onRegenerateSummary,
    regenerating,
    templates,
    onNewTemplate,
    onEditTemplate,
    viewerName,
    perPersonInsights = true,
    usage = null,
    usageError = null,
    // The kinds the server could NOT answer for. Threaded through rather than
    // re-derived: "I could not check knowledge bases" and "no knowledge base
    // holds a line from this" are different sentences, and the panel beside
    // the transcript has to be able to say the first one.
    usageUnchecked = [],
    currentUserId = null,
    onNavigate = null,
    onMakeTasks,
    taskLinks,
    taskHref,
    onOpenTask,
}: SummaryActionsLayoutProps) {
    const { t } = useTranslation();
    const isMobile = useMediaQuery('(max-width: 767px)');
    // The pane, not the viewport, decides: beside a library list (or inside a
    // project) the detail pane is far narrower than the window, and the fixed
    // actions track then squeezed the summary to one letter per line.
    const [paneRef, paneWidth] = useContainerWidth<HTMLDivElement>();
    const stacked = isMobile || (paneWidth !== null && paneWidth < STACK_BELOW_PX);

    if (tab === TABS.TRANSCRIPT) {
        const transcript = (
            <TranscriptView
                segments={(meeting.segments || []) as PlayerSegment[]}
                speakers={(meeting.speakers || []) as React.ComponentProps<typeof TranscriptView>['speakers']}
                fullText={(meeting.fullText || meeting.transcript) as string | undefined}
                meeting={meeting}
                onSeek={onSeek}
                onEditSpeakers={onEditSpeakers}
                // Owner-only, and the two rows are not drawn at all without
                // them: "Actie" and "Besluit" write on the NOTE, which a
                // colleague reading a shared meeting may not do. The other
                // three entries write into the viewer's own workspace and stay.
                onAddLineAction={onAddLineAction}
                onAddLineDecision={onAddLineDecision}
            />
        );
        const extracted = (
            <ExtractedPanel
                meeting={meeting}
                usage={usage}
                usageUnchecked={usageUnchecked}
                usageError={usageError}
                perPersonEnabled={perPersonInsights}
                currentUserId={currentUserId}
                onNavigate={onNavigate}
                // Owner-only, exactly like the popover rows: only somebody who
                // may edit the speakers gets asked about a missing one.
                onEditSpeakers={onEditSpeakers}
            />
        );
        const statistics = (
            <MeetingStatistics t={t}>
                <InsightsPanel meeting={meeting} onSeek={onSeek} viewerName={viewerName} perPersonEnabled={perPersonInsights} mode="full" />
            </MeetingStatistics>
        );
        // The panel is a RAIL beside the transcript, and under it on a phone —
        // the transcript is what the tab is for, so it keeps the width.
        return stacked ? (
            <div ref={paneRef} data-layout="stacked" className="flex flex-col gap-4">{transcript}{extracted}{statistics}</div>
        ) : (
            <div ref={paneRef} className="flex flex-col gap-4">
                <div data-layout="split" className="grid grid-cols-[minmax(0,1fr)_minmax(0,300px)] gap-4 items-start">
                    {transcript}
                    {extracted}
                </div>
                {statistics}
            </div>
        );
    }

    const summary = (
        <SummaryView
            summary={meeting.summary}
            onRegenerate={onRegenerateSummary}
            regenerating={regenerating}
            templates={templates}
            onNewTemplate={onNewTemplate}
            onEditTemplate={onEditTemplate}
            // For the rule "with which template was this written" (M4 step 3).
            // The note carries the id and the version at the moment of writing. The template
            // itself supplies only the name.
            meeting={meeting}
        />
    );
    const actions = (
        <div className="flex flex-col gap-4 min-w-0">
            <ActionItemsList
                items={meeting.actionItems || []}
                meeting={meeting}
                onToggle={onToggleActionItem}
                onEdit={onEditActionItem}
                onSeek={onSeek}
                onSetDestination={onSetActionDestination}
                onMakeTasks={onMakeTasks}
                taskLinks={taskLinks}
                taskHref={taskHref}
                onOpenTask={onOpenTask}
            />
            <DecisionsQuestionsPanel decisions={meeting.decisions || []} questions={meeting.questions || []} onSeek={onSeek} />
        </div>
    );

    return (
        <div ref={paneRef} data-layout={stacked ? 'stacked' : 'split'} className="flex flex-col gap-4">
            {stacked ? (
                <>
                    {summary}
                    {actions}
                </>
            ) : (
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,380px)] gap-4 min-h-[320px]">
                    {summary}
                    {actions}
                </div>
            )}
        </div>
    );
}

/**
 * "Meeting statistics" (speaking time, balance, interactivity): useful to
 * some, so kept, but folded away at the bottom of the transcript.
 */
function MeetingStatistics({ t, children }: { t: ReturnType<typeof useTranslation>['t']; children: React.ReactNode }) {
    return (
        <details className="group rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)]" data-testid="meeting-statistics">
            <summary className="cursor-pointer select-none px-4 py-3 font-medium text-[var(--ui-text)] focus-visible:outline-[length:var(--ui-focus-width)] focus-visible:outline-solid focus-visible:outline-[color:var(--ui-focus)]">
                {t('meetings_page.statistics', 'Meeting statistics')}
            </summary>
            <div className="border-t border-[var(--ui-border)] p-4">{children}</div>
        </details>
    );
}
