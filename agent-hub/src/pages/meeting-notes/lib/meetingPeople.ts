// The people of a meeting as the page shows them: faces with names, and the "N people" of a list row.
import { formatSpeakerLabel } from './format';
import type { TranslateFn } from '@/hooks/useTranslation';

export interface MeetingPerson {
    /** The speaker id (a name once the speakers are named) or the attendee name. */
    id: string;
    /** What the page writes: the name, or "Speaker 2" for a voice nobody has named yet. */
    name: string;
    /** A diarisation placeholder ("S1", "Speaker 2", "Guest-1"): no person behind it yet. */
    unnamed: boolean;
}

const PLACEHOLDER = /^(s|speaker[\s_-]?|spreker[\s_-]?|guest[\s_-]?|gast[\s_-]?)\d+$/i;

/** "S1", "Speaker 2", "Guest-1": a voice the transcription told apart but nobody named. */
export function isUnnamedSpeaker(id: unknown): boolean {
    return typeof id !== 'string' || !id.trim() || PLACEHOLDER.test(id.trim()) || /^unknown$/i.test(id.trim());
}

/**
 * Who was in the meeting: the speakers (their ids are their names once named), then attendees the transcript
 * never heard, in that order and each once. Unnamed voices stay, written "Speaker 2", so the count is honest.
 */
export function meetingPeople(
    meeting: { speakers?: readonly { id?: unknown }[] | null; attendees?: unknown } | null | undefined,
    t: TranslateFn,
): MeetingPerson[] {
    const out: MeetingPerson[] = [];
    const seen = new Set<string>();
    const add = (raw: unknown) => {
        if (typeof raw !== 'string' || !raw.trim()) return;
        const id = raw.trim();
        const key = id.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        const unnamed = isUnnamedSpeaker(id);
        out.push({ id, unnamed, name: unnamed ? formatSpeakerLabel(id.replace(/^s(\d+)$/i, '$1'), t) : id });
    };
    for (const s of meeting?.speakers || []) add(s?.id);
    if (Array.isArray(meeting?.attendees)) for (const a of meeting.attendees) add(a);
    return out;
}

/** "AV" for Anna de Vries, "PS" for Pieter Smit, "2" for Speaker 2. */
export function initialsOf(person: MeetingPerson): string {
    if (person.unnamed) return person.name.replace(/\D+/g, '').slice(0, 2) || '?';
    const words = person.name.split(/[\s.@_-]+/).filter(Boolean);
    // Dutch tussenvoegsels ("de", "van der") are not initials.
    const real = words.filter((w, i) => i === 0 || w[0] === w[0].toUpperCase());
    const picked = real.length > 1 ? [real[0], real[real.length - 1]] : real;
    return picked.map((w) => w[0].toUpperCase()).join('').slice(0, 2) || '?';
}

/** The six face tints, by position; theme tokens only. */
export const FACE_TONES = [
    'bg-[var(--ui-info-soft)] text-[var(--ui-info)]',
    'bg-[var(--ui-success-soft)] text-[var(--ui-success)]',
    'bg-[var(--ui-accent-soft)] text-[var(--ui-accent-ink)]',
    'bg-[var(--ui-warning-soft)] text-[var(--ui-warning)]',
    'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]',
    'bg-[var(--ui-bg-selected)] text-[var(--ui-text-muted)]',
] as const;
