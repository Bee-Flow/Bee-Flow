import type { TranslateFn } from '@/hooks/useTranslation';

/** What kind of failure a stored reason describes. */
export type FailureKind = 'no_speech' | 'interrupted' | 'too_long' | 'service' | 'unknown';

const lower = (v: unknown) => String(v ?? '').toLowerCase();

/**
 * A failed transcription stores the engine's own sentence ("pyannote returned
 * no speech…", "WhisperX returned no speech segments…"). A member cannot tell
 * from that whether the problem is theirs or Bee Flow's, and it is English on
 * a Dutch screen. This reads the kind from it, with plain string checks.
 */
export function failureKind(reason: unknown): FailureKind {
    const r = lower(reason);
    if (!r.trim()) return 'unknown';
    if (r.includes('no speech')) return 'no_speech';
    if (r.includes('stopped without finishing') || r.includes('server may have restarted')) return 'interrupted';
    if (r.includes('too long') || r.includes('timed out') || r.includes('timeout')) return 'too_long';
    const engines = ['pyannote', 'whisper', 'scaleway', 'azure', 'voxtral', 'mistral', 'deepgram', 'service', 'provider', 'unavailable', 'econnrefused', '502', '503', '500'];
    if (engines.some((e) => r.includes(e))) return 'service';
    return 'unknown';
}

/** The member's sentence for a failed transcription: what happened and what to do next. */
export function failureText(t: TranslateFn, reason: unknown): string {
    switch (failureKind(reason)) {
        case 'no_speech': return t('meeting_notes.failed_no_speech', 'No speech was found in the recording. Check that the right file was used and that the sound is audible, then try again.');
        case 'interrupted': return t('meeting_notes.failed_interrupted', 'Processing stopped before it finished. Try again: the recording is saved.');
        case 'too_long': return t('meeting_notes.failed_too_long', 'Transcribing took too long. Try again later, or split a very long recording.');
        case 'service': return t('meeting_notes.failed_service', 'The transcription service did not respond properly. Try again in a few minutes; if it keeps failing, ask your administrator.');
        default: return t('meeting_notes.failed_unknown', 'The transcription failed. Try again; if it keeps failing, ask your administrator.');
    }
}

/** The short form for a library row. */
export function failureShort(t: TranslateFn, reason: unknown): string {
    return failureKind(reason) === 'no_speech'
        ? t('meeting_notes.failed_short_no_speech', 'no speech found')
        : t('meetings.row_failed', 'transcription failed');
}
