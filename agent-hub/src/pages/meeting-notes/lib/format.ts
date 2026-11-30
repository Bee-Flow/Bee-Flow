import { intlLocale } from '@/hooks/useLocaleFormat';
import type { TranslateFn } from '@/hooks/useTranslation';

export function formatDuration(seconds?: number | null): string {
    // `Infinity` reaches here from `<audio>.duration` on containers with no
    // duration in the header (MediaRecorder WebM), and rendered literally as
    // "Infinity:NaN:NaN" in the player's time row.
    if (!Number.isFinite(seconds) || !seconds || seconds < 1) return '0:00';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * A meeting's length in words for a meta line: "39 min", "1 h 5 min", "2 h".
 * (formatDuration is the clock, "39:00", for a player position; a total reads
 * as a clock only to people who know it is mm:ss.) '' for no length.
 */
export function formatMeetingLength(seconds: number | null | undefined, t: TranslateFn): string {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
    const total = Math.max(1, Math.round(seconds / 60));
    const h = Math.floor(total / 60);
    const m = total % 60;
    if (h === 0) return t('meetings.duration_min', '{m} min', { m });
    if (m === 0) return t('meetings.duration_h', '{h} h', { h });
    return t('meetings.duration_h_min', '{h} h {m} min', { h, m });
}

/**
 * "just now" / "3 min. ago" / "2 days ago" within a week, then the short date,
 * in the language on screen (`locale` is the app locale: useTranslation's
 * resolvedLocale). English is written the British way, like the rest of the UI.
 */
export function formatRelativeDate(input?: Date | string | number | null, locale: string = 'en'): string {
    if (!input && input !== 0) return '';
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) return '';
    const tag = intlLocale(locale);
    const now = new Date();
    const diff = (now.getTime() - d.getTime()) / 1000;
    const rel = new Intl.RelativeTimeFormat(tag, { numeric: 'auto', style: 'short' });
    if (diff < 60) return rel.format(0, 'second');
    if (diff < 3600) return rel.format(-Math.floor(diff / 60), 'minute');
    if (diff < 86400) return rel.format(-Math.floor(diff / 3600), 'hour');
    if (diff < 604800) return rel.format(-Math.floor(diff / 86400), 'day');
    const sameYear = d.getFullYear() === now.getFullYear();
    return d.toLocaleDateString(tag, {
        month: 'short',
        day: 'numeric',
        ...(sameYear ? {} : { year: 'numeric' }),
    });
}

export function parseTimestampToSeconds(str?: string | number | null): number {
    if (typeof str === 'number') return str;
    if (!str) return 0;
    const parts = String(str).split(':').map(Number);
    if (parts.some(Number.isNaN)) return 0;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] || 0;
}

/**
 * A diarised speaker id as a name: "SPEAKER_01" → "Speaker 01" ("Spreker 01").
 * Pass `t` wherever the label is on screen; without it the label is English
 * (quotes copied into an English export, tests).
 */
export function formatSpeakerLabel(id?: string | number | null, t?: TranslateFn): string {
    if (!id) return t ? t('meeting_notes.speaker_unknown', 'Speaker') : 'Speaker';
    const cleaned = String(id).replace(/^speaker[_\s-]?/i, '');
    if (/^\d+$/.test(cleaned)) return t ? t('meeting_notes.speaker_n', 'Speaker {n}', { n: cleaned }) : `Speaker ${cleaned}`;
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function generateAutoTitle(t?: TranslateFn, locale: string = 'en'): string {
    const now = new Date();
    const tag = intlLocale(locale);
    const date = now.toLocaleDateString(tag, { month: 'short', day: 'numeric', year: 'numeric' });
    const time = now.toLocaleTimeString(tag, { hour: '2-digit', minute: '2-digit', hour12: false });
    return t ? t('meeting_notes.auto_title', 'Meeting {date} {time}', { date, time }) : `Meeting ${date} ${time}`;
}

// Speaker colors moved to buildSpeakerColorMap in lib/playerData.js: the old
// string-hash assignment here collided from 11 speakers on and repainted a
// speaker on rename.
