import useTranslation from '@/hooks/useTranslation';
import { AlertTriangle, Download, Info, RefreshCw } from 'lucide-react';
import type { MeetingNote } from './meetingDetailTypes';

/**
 * Shown in place of the player when a meeting's audio cannot be served.
 *
 * The point of this component is honesty. The old behaviour was a single
 * message — "Saved audio not found. Cannot reprocess — please upload again" —
 * which is wrong in two different ways: it reads as permanent data loss during
 * a passing storage outage, and it asks for a file that never existed when the
 * meeting was recorded in the browser.
 *
 * Three states, three different truths:
 *   recoverable          the durable copy is fine, the audio service is briefly
 *                        unreachable → offer Retry
 *   capture 'recording'  the bytes existed only here and are gone → say so, and
 *                        do NOT ask for a file the user cannot produce
 *   an import            Teams / Meet / Talk / Nextcloud: the original stays at
 *                        the source; Bee Flow's copy cannot be reached here →
 *                        say so calmly (an info note, not a loss warning)
 *   otherwise            an uploaded file → asking for the original is fair
 */

/** Where an imported note came from (`audio.capture` is the note's source), as the reprocess 410 names it. */
const IMPORT_SOURCES: Record<string, string> = {
    teams: 'Microsoft Teams',
    gmeet: 'Google Meet',
    talk: 'Nextcloud Talk',
    'talk-auto': 'Nextcloud Talk',
    nextcloud: 'Nextcloud',
};
export default function AudioUnavailable({ audio, onRetry }: { audio?: MeetingNote['audio']; onRetry?: () => void }) {
    const { t } = useTranslation();
    const recoverable = !!audio?.recoverable;
    const wasRecorded = audio?.capture === 'recording';
    const capture = typeof audio?.capture === 'string' ? audio.capture : '';
    const importedFrom = capture && Object.prototype.hasOwnProperty.call(IMPORT_SOURCES, capture) ? IMPORT_SOURCES[capture] : null;

    let title: string;
    let detail: string;
    if (recoverable) {
        title = t('meeting_notes.audio_temp_title', 'Audio is temporarily unavailable');
        detail = t('meeting_notes.audio_temp_detail', 'The recording is stored safely — the audio service just isn’t reachable right now.');
    } else if (wasRecorded) {
        title = t('meeting_notes.audio_gone_title', 'This recording is no longer available');
        detail = t('meeting_notes.audio_gone_detail', 'It was recorded in your browser, so no other copy of the audio exists. The transcript and summary below are what remains.');
    } else if (importedFrom) {
        title = t('meeting_notes.audio_imported_title', 'Audio not available here');
        detail = t('meeting_notes.audio_imported_gone_detail', 'Bee Flow cannot play its copy of this recording right now. The original recording stays in {source}. The transcript and summary below are complete.', { source: importedFrom });
    } else {
        title = t('meeting_notes.audio_saved_gone_title', 'The saved audio is no longer available');
        detail = t('meeting_notes.audio_saved_gone_detail', 'Upload the original file again to restore playback and re-transcribe it.');
    }

    return (
        <div
            className="flex flex-col items-center justify-center gap-2 rounded-xl border px-4 py-6 text-center bg-[var(--bg-secondary)] border-[var(--border-default)]"
        >
            {importedFrom && !recoverable ? (
                <Info data-testid="audio-unavailable-icon" data-tone="info" className="w-6 h-6 text-[var(--text-muted)]" />
            ) : (
                <AlertTriangle data-testid="audio-unavailable-icon" data-tone="warning" className="w-6 h-6" style={{ color: recoverable ? '#f59e0b' : '#ef4444' }} />
            )}
            <p className="text-sm font-semibold text-[var(--text-primary)]">{title}</p>
            <p className="text-xs max-w-md text-[var(--text-muted)]">{detail}</p>
            {recoverable && onRetry && (
                <button
                    type="button"
                    onClick={onRetry}
                    className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium [background:var(--accent-primary)] [color:#fff]!"
                >
                    <RefreshCw className="w-3.5 h-3.5" />
                    {t('meeting_notes.audio_retry', 'Try again')}
                </button>
            )}
        </div>
    );
}

/**
 * Quiet warning for a note that plays fine today but has no durable backup —
 * on a multi-replica deploy that is one restart from the state above. Offers the
 * download, which is the user's own escape hatch while it still exists.
 */
export function AudioNotBackedUp({ downloadUrl }: { downloadUrl?: string | null }) {
    const { t } = useTranslation();
    return (
        <div
            className="flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px] [background:var(--bg-secondary)] [border-color:#f59e0b] [color:var(--text-muted)]!"
        >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 [color:#f59e0b]" />
            <span className="flex-1">{t('meeting_notes.audio_no_backup', 'This recording doesn’t have a durable backup yet.')}</span>
            {downloadUrl && (
                <a
                    href={downloadUrl}
                    className="inline-flex items-center gap-1 font-medium hover:underline text-[var(--accent-primary)]"
                >
                    <Download className="w-3.5 h-3.5" />
                    {t('chat.download', 'Download')}
                </a>
            )}
        </div>
    );
}
