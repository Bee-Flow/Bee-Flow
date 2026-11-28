import { useEffect, useEffectEvent, useState, type MouseEventHandler } from 'react';
import { Banner } from '@/ui/Banner';
import useTranslation from '../../hooks/useTranslation';
import MeetingsLibraryPage from './library/MeetingsLibraryPage';
import MeetingDetail from './detail/MeetingDetail';
import { useCapture } from './capture/CaptureContext';
import useTranscriptions from './hooks/useTranscriptions';
import useMeetingTags from './hooks/useMeetingTags';
import { useRecorder, type ProviderFallback } from './hooks/RecorderContext';
import type { MeetingRowPatch } from './detail/meetingDetailTypes';
import useMeetingRouteSelection, { type MeetingNavigate } from './useMeetingRouteSelection';
import { neighboursOf } from './lib/meetingNeighbours';

/**
 * Meetings (redesign 5.6, increment 6). Two pages under /app/meetings:
 *
 *   /app/meetings        the list (Past, Upcoming), a LibraryPage
 *   /app/meetings/<id>   one meeting, an ItemPage with Notes, Transcript and
 *                        Recording; "Meetings" in its header goes back
 *
 * The list stays loaded while a meeting is open, so going back is instant and
 * a meeting that finishes transcribing meanwhile shows "Notes ready" there.
 */

/**
 * `onNavigate` is the SPA's in-app router (studioApps hands it to every
 * section). It travels down to MeetingDetail because the Used-by rows, the
 * outputs bar and the delete confirmation all render a colleague-safe link
 * to whatever depends on a meeting — and without it every one of those rows
 * is plain text with no way through. Optional on purpose: this page is also
 * mounted standalone, where there is no router to hand down.
 */
interface MeetingNotesInnerProps {
    user?: { id?: string; displayName?: string; username?: string } | null;
    onNavigate?: MeetingNavigate | null;
    /** Kept for hosts that pass it; the meeting page's own "Meetings" crumb is the way back now. */
    onBack?: MouseEventHandler<HTMLButtonElement>;
    initialMeetingId?: string | null;
    /**
     * The route the page is mounted at, which the selected meeting is written under:
     * `meetings` (the hub shell's /app/meetings) unless the host says otherwise.
     */
    basePath?: string;
}

function MeetingNotesInner({ user, initialMeetingId = null, onNavigate = null, basePath }: MeetingNotesInnerProps) {
    const { t } = useTranslation();
    const { items, loading, error, reload, removeLocal, patchLocal } = useTranscriptions();
    const { openCapture } = useCapture();
    const { selectedId, select } = useMeetingRouteSelection({ initialMeetingId, onNavigate, openCapture, basePath });
    const { version, consumeLastResult, lastResultId } = useRecorder();

    // The tag vocabulary with counts; re-asked when a tag changes on a note.
    const [tagsKey, setTagsKey] = useState(0);
    const { tags } = useMeetingTags(items, tagsKey);

    // A recording that was too long for the on-device model went to a cloud
    // engine instead: a soft notice, so the member knows why.
    const [fallbackNotice, setFallbackNotice] = useState<ProviderFallback | null>(null);

    // A capture that finished anywhere in the app: refresh the list and open
    // the new meeting (also when it finished while this page was not mounted).
    const claimResult = useEffectEvent(() => {
        reload().then(() => {
            const { id, meta } = consumeLastResult();
            if (id) select(id, { replace: true });
            if (meta?.providerFallback) setFallbackNotice(meta.providerFallback);
        });
    });
    useEffect(() => {
        if (lastResultId) claimResult();
    }, [lastResultId]);
    useEffect(() => {
        if (version !== 0) claimResult();
    }, [version]);

    // Informational, not actionable: it goes by itself.
    useEffect(() => {
        if (!fallbackNotice) return undefined;
        const timer = setTimeout(() => setFallbackNotice(null), 10000);
        return () => clearTimeout(timer);
    }, [fallbackNotice]);

    const onDeleted = (id: string) => {
        removeLocal(id);
        if (selectedId === id) select(null, { replace: true });
        setTagsKey((k) => k + 1);
    };

    const onChanged = (id: string, patch: MeetingRowPatch) => {
        patchLocal(id, patch);
        if (patch && Object.prototype.hasOwnProperty.call(patch, 'tags')) setTagsKey((k) => k + 1);
    };

    const notice = fallbackNotice ? (
        <Banner
            message={t('meetings.fallback_notice', 'Your recording was too long for the on-device model — transcribed via {provider} instead.', { provider: fallbackNotice.to })}
            onDismiss={() => setFallbackNotice(null)}
        />
    ) : null;

    // Newer / older in the meeting's header: the list's own order (newest first), as the old rail beside it was.
    const neighbours = neighboursOf(items, selectedId, select);

    if (selectedId) {
        return (
            <div className="flex h-full flex-col bg-[var(--ui-bg-app)]">
                {notice}
                <div className="min-h-0 flex-1">
                    <MeetingDetail
                        id={selectedId}
                        currentUserId={user?.id}
                        currentUserName={user?.displayName || user?.username || ''}
                        onBack={() => select(null)}
                        onChanged={onChanged}
                        onDeleted={onDeleted}
                        onOpenNote={(id) => select(id)}
                        onNavigate={onNavigate}
                        neighbours={neighbours}
                    />
                </div>
            </div>
        );
    }

    return (
        <div className="h-full bg-[var(--ui-bg-app)]">
            <MeetingsLibraryPage
                meetings={items}
                loading={loading}
                error={error as Error | null}
                onRetry={reload}
                currentUserId={user?.id}
                tags={tags}
                onOpen={(id) => select(id)}
                onNewMeeting={() => openCapture()}
                notice={notice}
            />
        </div>
    );
}

export default function MeetingNotesPage(props: MeetingNotesInnerProps) {
    return <MeetingNotesInner {...props} />;
}
