import { X } from 'lucide-react';
import { IconButton } from '@/ui/IconButton';
import useTranslation from '@/hooks/useTranslation';
import * as api from '@/api/transcriptionsApi';
import AudioUnavailable, { AudioNotBackedUp } from './AudioUnavailable';
import WaveformPlayer from './WaveformPlayer';
import type { MeetingNote } from './meetingDetailTypes';
import type { TimelineMarker } from './player/player.types';

/**
 * The player, one instance on every tab so a jump keeps playing: the full timeline (speaker rows, chapters) and
 * the audio notices on Recording, a compact one that stays in view while you read on the other tabs (on Notes
 * with a close button: it opened for one moment). Without audio only Recording says why.
 */
export default function RecordingSlot({ data, full, refresh, onReady, onDuration, panes, onClose }: {
    data: MeetingNote; full: boolean; refresh: () => Promise<void>;
    onReady: (handle: { seek: (sec: number) => void }) => void; onDuration: (seconds: number) => void;
    panes: { player: { timelineMarkers: TimelineMarker[]; mentionMarkers: TimelineMarker[] } };
    onClose?: () => void;
}) {
    const { t } = useTranslation();
    if (data.audio && data.audio.available === false) {
        return full ? <AudioUnavailable audio={data.audio} onRetry={refresh} /> : null;
    }
    return (
        <div className={full ? 'flex flex-col gap-3' : 'sticky top-0 z-10 -mt-2 flex items-start gap-2 bg-[var(--ui-bg-surface)] pb-2 pt-2'} data-testid="meeting-player-slot" data-compact={full ? undefined : 'true'}>
            <div className="min-w-0 flex-1">
                <WaveformPlayer
                    audioSrc={api.audioUrl(data.id)}
                    onReady={onReady}
                    onDuration={onDuration}
                    markers={panes.player.timelineMarkers}
                    mentionMarkers={panes.player.mentionMarkers}
                    {...timelineOf(data, full)}
                    durationSeconds={data.durationSeconds || 0}
                />
            </div>
            {onClose && <IconButton icon={X} label={t('meetings_v2.close_player', 'Close the player')} onClick={onClose} size="sm" />}
            {full && notBackedUp(data) && <AudioNotBackedUp downloadUrl={api.audioDownloadUrl(data.id)} />}
        </div>
    );
}

/** The audio lives on this server only, while storage for a copy is configured: say so, with a download. */
const notBackedUp = (data: MeetingNote) => !!(data.audio?.localOnly && data.audio?.storageConfigured);

const NO_TIMELINE = { segments: [], speakers: [], chapters: [] };

/** The speaker rows and chapters of the full player; the compact one shows the waveform and the markers only. */
function timelineOf(data: MeetingNote, full: boolean) {
    if (!full) return NO_TIMELINE;
    return { segments: data.segments || [], speakers: data.speakers || [], chapters: data.chapters || [] };
}
