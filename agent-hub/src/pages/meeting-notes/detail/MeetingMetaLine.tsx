import type React from 'react';
import { AlertTriangle, Loader2, Play, VolumeX } from 'lucide-react';
import { Button } from '@/ui/Button';
import { cx, PAGE_COLUMN, TEXT_MD, TEXT_SM } from '@/ui/cx';
import useTranslation from '@/hooks/useTranslation';
import { intlLocale } from '@/hooks/useLocaleFormat';
import { formatMeetingLength } from '../lib/format';
import { meetingPeople } from '../lib/meetingPeople';
import MeetingFaces from './MeetingFaces';
import SourceBadge from './SourceBadge';
import type { MeetingNote } from './meetingDetailTypes';

/**
 * The meeting's own header block, under the page header (meetings round 2, 2026-11-28):
 *
 *   [Teams]  Thursday 27 November 2026, 09:00 · 39 min · Dutch            [▶ Play recording]
 *   (AV)(PS)(LT)  Anna de Vries, Pieter Smit and Lid Testkantoor            #verhuizing #facilitair  + Add tag
 *
 * Where it came from, when and how long, who was in it as faces with names, the tags (owners add and remove them
 * here), and the one way to hear it: "Play recording", or a quiet "No recording" that opens the Recording tab,
 * which says why. A meeting still being transcribed, or failed, says so here instead of the play button.
 */
interface MeetingMetaLineProps {
    meeting: MeetingNote;
    /** The length the player measured, once it knows: it wins over the stored estimate. */
    durationSeconds?: number;
    /** The tag row (TagRow): owners edit there. */
    tags?: React.ReactNode;
    /** Plays the recording (opens the compact player); absent while there is nothing to play. */
    onPlay?: () => void;
    /** Opens the Recording tab, which says why there is no audio. */
    onShowRecording?: () => void;
}

export default function MeetingMetaLine({ meeting, durationSeconds, tags, onPlay, onShowRecording }: MeetingMetaLineProps) {
    const { t, resolvedLocale } = useTranslation();
    const people = meetingPeople(meeting as Parameters<typeof meetingPeople>[0], t);
    const parts = [
        whenOf(meeting.createdAt, resolvedLocale),
        formatMeetingLength(durationSeconds ?? meeting.durationSeconds, t),
        languageOf(meeting.language, resolvedLocale),
    ].filter(Boolean);

    return (
        <div className="shrink-0 border-b border-[var(--ui-border)] bg-[var(--ui-bg-surface)]" data-testid="meeting-meta">
            <div className={cx('flex flex-col gap-3 py-4', PAGE_COLUMN)}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <SourceBadge source={meeting.source as string | undefined} />
                    <span className={cx('text-[var(--ui-text-muted)]', TEXT_MD)}>{parts.join(' · ')}</span>
                    <span className="ml-auto flex items-center gap-2">
                        <HearIt meeting={meeting} onPlay={onPlay} onShowRecording={onShowRecording} />
                    </span>
                </div>
                {(people.length > 0 || tags) && (
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                        {people.length > 0 && (
                            <div className="flex min-w-0 items-center gap-2.5">
                                <MeetingFaces people={people} />
                                <span className={cx('min-w-0 truncate text-[var(--ui-text)]', TEXT_SM)} data-testid="meeting-people">
                                    {namesOf(people.map((p) => p.name), t)}
                                </span>
                            </div>
                        )}
                        {tags ? <div className="min-w-0">{tags}</div> : null}
                    </div>
                )}
            </div>
        </div>
    );
}

/** "Play recording", the state of a meeting still being made, or the quiet way to why there is no audio. */
function HearIt({ meeting, onPlay, onShowRecording }: Pick<MeetingMetaLineProps, 'meeting' | 'onPlay' | 'onShowRecording'>) {
    const { t } = useTranslation();
    if (meeting.status === 'processing') {
        return (
            <span className={cx('inline-flex items-center gap-1.5 text-[var(--ui-text-muted)]', TEXT_SM)} role="status">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                {t('meetings_page.status_transcribing', 'Transcribing')}
            </span>
        );
    }
    if (meeting.status === 'failed') {
        return (
            <span className={cx('inline-flex items-center gap-1.5 text-[var(--ui-danger)]', TEXT_SM)}>
                <AlertTriangle className="size-4" aria-hidden="true" />
                {t('meetings_page.status_failed', 'Failed')}
            </span>
        );
    }
    if (meeting.audio && meeting.audio.available === false) {
        return onShowRecording ? (
            <Button size="sm" variant="ghost" icon={VolumeX} onClick={onShowRecording} data-testid="meeting-no-recording">
                {t('meetings_v2.no_recording', 'No recording')}
            </Button>
        ) : null;
    }
    return onPlay ? (
        <Button size="sm" icon={Play} onClick={onPlay} data-testid="meeting-play">{t('meetings_v2.play', 'Play recording')}</Button>
    ) : null;
}

/** "Anna", "Anna and Pieter", "Anna, Pieter and 3 others". */
function namesOf(names: string[], t: ReturnType<typeof useTranslation>['t']): string {
    if (names.length === 1) return names[0];
    if (names.length === 2) return t('meetings_v2.names_two', '{a} and {b}', { a: names[0], b: names[1] });
    if (names.length === 3) return t('meetings_v2.names_three', '{a}, {b} and {c}', { a: names[0], b: names[1], c: names[2] });
    return t('meetings_v2.names_more', '{a}, {b} and {count} others', { a: names[0], b: names[1], count: names.length - 2 });
}

/** "Thursday 27 November 2026, 09:00" in the interface's language. */
function whenOf(value: unknown, locale: string | undefined): string {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    try {
        return new Intl.DateTimeFormat(intlLocale(locale || 'en'), {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
        }).format(d);
    } catch {
        return d.toLocaleString();
    }
}

/** "Dutch" / "Nederlands" for a stored "nl"; the code itself when the browser cannot name it. */
function languageOf(code: unknown, locale: string | undefined): string | null {
    if (typeof code !== 'string' || !code.trim()) return null;
    try {
        const name = new Intl.DisplayNames([locale || 'en'], { type: 'language' }).of(code.trim());
        return name ? name.charAt(0).toUpperCase() + name.slice(1) : code.toUpperCase();
    } catch {
        return code.toUpperCase();
    }
}
