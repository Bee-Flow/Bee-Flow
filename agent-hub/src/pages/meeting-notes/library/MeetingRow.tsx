import { AudioLines, TriangleAlert } from 'lucide-react';
import { ListRow } from '@/ui/ListRow';
import { Tag } from '@/ui/Tag';
import useTranslation from '@/hooks/useTranslation';
import { formatMeetingLength } from '../lib/format';
import { failureShort } from '../lib/failureText';
import { meetingDate } from '../lib/meetingDates';
import { getSourceMeta } from '../lib/sourceMeta';
import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * One meeting in the Meetings list (redesign 5.6):
 *
 *   Overleg kantoorverhuizing                                Notes ready
 *   27 Nov · 39 min · Teams · 3 actions open
 *
 * The meta line is date · duration · source · one status phrase, read from
 * the list aggregates the server computes (`actionsOpen` / `actionsTotal` /
 * `failureReason`, transcriptionStore LIST_AGGREGATES), never from an
 * action_items array a list row does not carry. On the right the background
 * status: "Transcribing" while Bee works on it, "Notes ready" for a day after
 * it finished, "Failed" when it did not.
 */

/** One note as the library list carries it (GET /api/transcriptions, list aggregates). */
export interface LibraryMeeting {
    id: string;
    title?: string;
    fileName?: string;
    status?: string;
    source?: string;
    createdAt?: string;
    durationSeconds?: number;
    failureReason?: string;
    actionsTotal?: number;
    actionsOpen?: number;
    actionItems?: unknown[];
    sharedGroups?: string[];
    isPublished?: boolean;
    isOwner?: boolean;
    ownerId?: string;
    tags?: string[];
    transcriptSnippet?: string;
    fullText?: string;
    transcript?: string;
}

interface MeetingRowProps {
    meeting: LibraryMeeting;
    active: boolean;
    onClick: () => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The background status a row shows: null for a finished meeting older than a day. */
export function meetingStatus(meeting: LibraryMeeting, now: number = Date.now()): 'transcribing' | 'ready' | 'failed' | null {
    const status = meeting.status || 'completed';
    if (status === 'processing') return 'transcribing';
    if (status === 'failed') return 'failed';
    // From when the meeting came in, not its last edit: ticking an action item is not "notes ready" again.
    const added = Date.parse(meeting.createdAt || '');
    return Number.isFinite(added) && now - added < DAY_MS ? 'ready' : null;
}

export function actionsPhrase(meeting: LibraryMeeting, t: TranslateFn): string {
    const status = meeting.status || 'completed';
    if (status === 'processing') return '';
    // The engine's own sentence stays out of the list: a plain phrase in the reader's language.
    if (status === 'failed') return failureShort(t, meeting.failureReason);
    const total = Number(meeting.actionsTotal) || 0;
    const open = Number(meeting.actionsOpen) || 0;
    if (open === 1) return t('meetings.row_actions_open_one', '1 action open');
    if (open > 0) return t('meetings.row_actions_open', '{count} actions open', { count: open });
    if (total > 0) return t('meetings.row_actions_done', 'all done');
    return '';
}

export default function MeetingRow({ meeting, active, onClick }: MeetingRowProps) {
    const { t, resolvedLocale } = useTranslation();
    const status = meetingStatus(meeting);
    const source = getSourceMeta(meeting.source);
    const groups = Array.isArray(meeting.sharedGroups) ? meeting.sharedGroups.length : 0;
    const shared = meeting.isPublished
        ? (groups > 0 ? t('meetings.row_shared_groups', 'Shared with {count} groups', { count: groups }) : t('meetings.row_shared_org', 'Shared with your organisation'))
        : '';
    const meta = [
        meetingDate(meeting.createdAt, resolvedLocale),
        formatMeetingLength(meeting.durationSeconds, t),
        source?.label,
        shared,
        actionsPhrase(meeting, t),
    ].filter(Boolean).join(' · ');
    const label = status === 'transcribing'
        ? t('meetings_page.status_transcribing', 'Transcribing')
        : status === 'ready'
            ? t('meetings_page.status_ready', 'Notes ready')
            : status === 'failed' ? t('meetings_page.status_failed', 'Failed') : null;

    return (
        <div data-testid="meeting-row" data-status={status || undefined}>
            <ListRow
                icon={status === 'failed' ? TriangleAlert : AudioLines}
                title={meeting.title || t('meetings.untitled', 'Untitled meeting')}
                meta={meta}
                trailing={label ? <Tag label={label} /> : undefined}
                selected={active}
                onOpen={onClick}
            />
        </div>
    );
}
