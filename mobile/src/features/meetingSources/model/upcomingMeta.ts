/**
 * What an upcoming meeting's row may say. The rules are the web's own
 * (generated copy in ../mirror, pages/meeting-notes/lib/upcomingMeta.ts, held
 * to it by upcomingMeta.lockstep.test.ts): what we do not know we do not say.
 * No provider sends a duration (it is `end - start`, and unknown for an
 * all-day event); an empty attendee list means "the calendar told us
 * nothing", never "nobody is coming". This file adapts the web's shapes to the
 * phone's callers: loose meeting rows in, the footer sentences keyed
 * `i18nKey`.
 */

import type { TranslateFn } from '@/core/i18n';

import {
    attendeeCountOf as webAttendeeCountOf,
    attendeeNotices as webAttendeeNotices,
    meetingTags as webMeetingTags,
    metaSegments as webMetaSegments,
    type UpcomingMeeting,
} from '../mirror/upcomingMeta';

export { autoRecordingHint, durationPhrase, recordReasonHint, toggleStateLabel } from '../mirror/upcomingMeta';
export type { MetaSegment } from '../mirror/upcomingMeta';

/** A calendar meeting as the rows hand it over, in whatever shape, read defensively. */
const asMeeting = (m: unknown) => m as UpcomingMeeting | null | undefined;

/** How many people, or null when the calendar does not say. */
export const attendeeCountOf = (meeting: unknown): number | null => webAttendeeCountOf(asMeeting(meeting));

/** `time · duration · participants`, leaving out what is unknown (but never the head count). */
export const metaSegments = (m: { start: unknown; end: unknown }, t: TranslateFn) => webMetaSegments(asMeeting(m), t);

export const meetingTags = (m: { tags?: unknown }): string[] => webMeetingTags(asMeeting(m));

/** A footer sentence, carried as its catalogue key and English. */
export interface Notice {
    i18nKey: string;
    en: string;
}

export interface NoticeRow {
    provider: 'talk' | 'gmeet' | 'teams';
    status: string;
    organizerSelf?: boolean;
}

/** The footer: what the other participants get, per provider, only for rows that will make a note. */
export function attendeeNotices(input: {
    rows: readonly NoticeRow[];
    postSummaryBack: boolean | undefined;
    meetAutoRecordArmed: boolean;
    teamsAutoRecordArmed?: boolean;
}): Notice[] {
    return webAttendeeNotices({
        rows: input.rows.map((r) => ({ provider: r.provider, status: r.status, m: { organizerSelf: r.organizerSelf } })),
        postSummaryBack: input.postSummaryBack,
        meetAutoRecordArmed: input.meetAutoRecordArmed,
        teamsAutoRecordArmed: input.teamsAutoRecordArmed === true,
    }).map(({ key, en }) => ({ i18nKey: key, en }));
}
