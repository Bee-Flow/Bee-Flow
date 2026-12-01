import { AudioLines, Check, Loader2, Share2, TriangleAlert } from 'lucide-react';
import { cx, TEXT_MD, TEXT_XS } from '@/ui/cx';
import useTranslation from '@/hooks/useTranslation';
import { intlLocale } from '@/hooks/useLocaleFormat';
import { formatMeetingLength } from '../lib/format';
import { failureShort } from '../lib/failureText';
import { meetingDate } from '../lib/meetingDates';
import SourceBadge from '../detail/SourceBadge';
import { isImportedSource } from '../lib/sourceBadge';
import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * One meeting in the Meetings list (meetings round 2, 2026-11-28):
 *
 *   [▮▮]  Overleg kantoorverhuizing                        #verhuizing  [Teams]  ↗   Notes ready
 *         27 Nov, 09:00 · 39 min · 3 people · 3 actions open
 *
 * A tile (the meeting kind; a spinner while Bee transcribes, a warning when it failed, a tick box while picking
 * meetings for the report), the title as the row's one click target, one meta line (when, how long, how many
 * people, the open actions), and on the right the first tags, where it came from, whether it is shared, and the
 * background status. The meta line reads the list aggregates the server computes (`actionsOpen` /
 * `actionsTotal` / `failureReason`, transcriptionStore LIST_AGGREGATES), never an action_items array a list row
 * does not carry.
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
    speakerCount?: number;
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
    /** Picking meetings for the report: the tile is a tick box. */
    selectMode?: boolean;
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

/** "27 Nov, 09:00": the day and the time the meeting came in. */
function whenOf(value: string | undefined, locale: string | undefined): string {
    const day = meetingDate(value, locale);
    const ms = Date.parse(value || '');
    if (!day || !Number.isFinite(ms)) return day;
    try {
        return `${day}, ${new Intl.DateTimeFormat(intlLocale(locale), { hour: '2-digit', minute: '2-digit' }).format(new Date(ms))}`;
    } catch {
        return day;
    }
}

function peopleOf(count: unknown, t: TranslateFn): string {
    const n = Number(count) || 0;
    if (n <= 0) return '';
    return n === 1 ? t('meetings_v2.people_one', '1 person') : t('meetings_v2.people_other', '{count} people', { count: n });
}

const STATUS_TONE = {
    transcribing: 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]',
    ready: 'bg-[var(--ui-success-soft)] text-[var(--ui-success)]',
    failed: 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]',
} as const;

export default function MeetingRow({ meeting, active, onClick, selectMode = false }: MeetingRowProps) {
    const { t, resolvedLocale } = useTranslation();
    const status = meetingStatus(meeting);
    const shared = sharedText(meeting, t);
    const meta = [
        whenOf(meeting.createdAt, resolvedLocale),
        formatMeetingLength(meeting.durationSeconds, t),
        peopleOf(meeting.speakerCount, t),
        actionsPhrase(meeting, t),
    ].filter(Boolean).join(' · ');

    return (
        <div
            data-testid="meeting-row"
            data-status={status || undefined}
            data-selected={active || undefined}
            className={cx(
                'group relative flex items-center gap-4 rounded-[var(--ui-radius-lg)] px-3 py-3 transition-colors',
                active ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-subtle)]',
            )}
        >
            <Tile status={status} selectMode={selectMode} picked={active} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <button
                    type="button"
                    onClick={onClick}
                    aria-current={active ? 'true' : undefined}
                    aria-pressed={selectMode ? active : undefined}
                    className={cx(
                        'block min-w-0 truncate text-left font-medium text-[var(--ui-text)] after:absolute after:inset-0 after:rounded-[var(--ui-radius-lg)] after:content-[\'\']',
                        'focus-visible:outline-none focus-visible:after:outline-[length:var(--ui-focus-width)] focus-visible:after:outline-solid focus-visible:after:outline-[color:var(--ui-focus)]',
                        TEXT_MD,
                    )}
                >
                    {meeting.title || t('meetings.untitled', 'Untitled meeting')}
                </button>
                <span className={cx('truncate', status === 'failed' ? 'text-[var(--ui-danger)]' : 'text-[var(--ui-text-subtle)]', TEXT_XS)} data-testid="meeting-row-meta">
                    {meta}
                    {/* Read with the row; on screen the share icon on the right says it. */}
                    {shared && <span className="sr-only"> · {shared}</span>}
                </span>
            </div>
            <RowExtras meeting={meeting} shared={shared} />
            <StatusLabel status={status} />
        </div>
    );
}

function sharedText(meeting: LibraryMeeting, t: TranslateFn): string {
    if (!meeting.isPublished) return '';
    const groups = Array.isArray(meeting.sharedGroups) ? meeting.sharedGroups.length : 0;
    return groups > 0 ? t('meetings.row_shared_groups', 'Shared with {count} groups', { count: groups }) : t('meetings.row_shared_org', 'Shared with your organisation');
}

/** On the right of a row, on a laptop or larger: the first tags, where it came from, whether it is shared. */
function RowExtras({ meeting, shared }: { meeting: LibraryMeeting; shared: string }) {
    return (
        <div className="hidden shrink-0 items-center gap-2 md:flex">
            {(meeting.tags || []).slice(0, 2).map((tag) => (
                <span key={tag} className={cx('max-w-[140px] truncate text-[var(--ui-text-subtle)]', TEXT_XS)}>#{tag}</span>
            ))}
            {isImportedSource(meeting.source) && <SourceBadge source={meeting.source} />}
            {shared && (
                <span className="relative z-10 inline-flex text-[var(--ui-text-subtle)]" title={shared} aria-hidden="true">
                    <Share2 className="size-3.5" />
                </span>
            )}
        </div>
    );
}

/** "Transcribing", "Notes ready" (for a day) or "Failed"; nothing for a finished meeting older than that. */
function StatusLabel({ status }: { status: ReturnType<typeof meetingStatus> }) {
    const { t } = useTranslation();
    if (!status) return null;
    const label = {
        transcribing: t('meetings_page.status_transcribing', 'Transcribing'),
        ready: t('meetings_page.status_ready', 'Notes ready'),
        failed: t('meetings_page.status_failed', 'Failed'),
    }[status];
    return <span className={cx('shrink-0 rounded-full px-2 py-0.5 font-medium', STATUS_TONE[status], TEXT_XS)}>{label}</span>;
}

/** The kind of the row, what Bee is doing with it, or, while picking for the report, a tick box. */
function Tile({ status, selectMode, picked }: { status: ReturnType<typeof meetingStatus>; selectMode: boolean; picked: boolean }) {
    if (selectMode) {
        return (
            <span aria-hidden="true" className={cx(
                'grid size-10 shrink-0 place-items-center rounded-[var(--ui-radius-md)] border-2 transition-colors',
                picked ? 'border-[var(--ui-primary)] bg-[var(--ui-primary)] text-[var(--ui-on-primary)]' : 'border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] text-transparent',
            )}>
                <Check className="size-5" strokeWidth={3} />
            </span>
        );
    }
    const Icon = status === 'failed' ? TriangleAlert : status === 'transcribing' ? Loader2 : AudioLines;
    return (
        <span aria-hidden="true" className={cx(
            'grid size-10 shrink-0 place-items-center rounded-[var(--ui-radius-md)]',
            status === 'failed' ? 'bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]' : 'bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)] group-hover:bg-[var(--ui-bg-surface)]',
        )}>
            <Icon className={cx('size-5', status === 'transcribing' && 'animate-spin')} />
        </span>
    );
}

