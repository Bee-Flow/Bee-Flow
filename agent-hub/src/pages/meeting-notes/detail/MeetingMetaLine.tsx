import type React from 'react';
import { cx, TEXT_SM } from '@/ui/cx';
import useTranslation from '@/hooks/useTranslation';
import { formatMeetingLength } from '../lib/format';
import { getSourceMeta } from '../lib/sourceMeta';
import { meetingDate } from '../lib/meetingDates';
import type { MeetingNote } from './meetingDetailTypes';

/**
 * The line under the meeting's header (redesign 5.6): "27 Nov 2026 · 39 min ·
 * 3 speakers · Dutch", where it came from (Teams, Meet, Talk), and the tags,
 * which the caller hands in (owners can add and remove them there).
 */
export default function MeetingMetaLine({ meeting, durationSeconds, tags }: { meeting: MeetingNote; durationSeconds?: number; tags?: React.ReactNode }) {
    const { t, resolvedLocale } = useTranslation();
    const source = getSourceMeta(meeting.source as string | undefined);
    const speakers = Number(meeting.speakerCount) || 0;
    const parts = [
        meetingDate(meeting.createdAt, resolvedLocale, 'always'),
        formatMeetingLength(durationSeconds ?? meeting.durationSeconds, t),
        speakers > 0 ? (speakers === 1 ? t('meetings.one_speaker', '1 speaker') : t('meetings.n_speakers', '{count} speakers', { count: speakers })) : null,
        languageOf(meeting.language, resolvedLocale),
    ].filter(Boolean);

    return (
        <div className={cx('flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--ui-border)] bg-[var(--ui-bg-app)] px-4 py-2 text-[var(--ui-text-muted)] sm:px-8', TEXT_SM)} data-testid="meeting-meta">
            <span>{parts.join(' · ')}</span>
            {source && <span title={source.title}>{source.label}</span>}
            {tags ? <div className="min-w-0">{tags}</div> : null}
        </div>
    );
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
