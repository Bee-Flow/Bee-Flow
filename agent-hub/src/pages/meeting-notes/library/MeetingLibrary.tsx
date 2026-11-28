import { useMemo, useState } from 'react';
import { AlertTriangle, Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import useTranslation from '@/hooks/useTranslation';
import MeetingRow from './MeetingRow';
import PastToolbar, { TagChips, type OwnerFilter, type SortKey, type TagCount } from './PastToolbar';
import LibraryEmptyState from './LibraryEmptyState';
import { groupByDate } from '../lib/meetingGroups';
import ReportModal from './ReportModal';
import { messageOf } from '@/utils/caughtError';
import type { MeetingNote } from '../detail/meetingDetailTypes';

const REPORT_MAX_NOTES = 10;

/**
 * The Past tab of Meetings (redesign 5.6): one toolbar row (filter, whose,
 * sort, "Select for report"), the tags as chips with counts, then one row per
 * meeting. "Select for report" (or "Report across meetings" in the header's
 * menu) turns the rows into a selection of up to ten, with one button that
 * writes the report.
 */
interface MeetingLibraryProps {
    meetings: MeetingNote[];
    loading: boolean;
    error: Error | null;
    onRetry: () => Promise<void> | void;
    currentUserId?: string | null;
    onOpen: (id: string) => void;
    onCapture: () => void;
    tags?: TagCount[];
    /** Report mode: rows are picked instead of opened. */
    selectMode?: boolean;
    onExitSelectMode?: () => void;
    /** Starts report mode from the toolbar ("Select for report"). */
    onStartReport?: () => void;
}

export default function MeetingLibrary({
    meetings, loading, error, onRetry, currentUserId, onOpen, onCapture, tags = [], selectMode = false, onExitSelectMode, onStartReport,
}: MeetingLibraryProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [sort, setSort] = useState<SortKey>('recent');
    const [owner, setOwner] = useState<OwnerFilter>('all');
    const [tag, setTag] = useState<string | null>(null);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
    const [reportOpen, setReportOpen] = useState(false);

    const toggleSelected = (m: MeetingNote) => {
        if (m.status === 'processing' || m.status === 'failed') return;
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(m.id)) next.delete(m.id);
            else if (next.size < REPORT_MAX_NOTES) next.add(m.id);
            return next;
        });
    };
    const exitSelectMode = () => { setSelectedIds(new Set()); onExitSelectMode?.(); };
    const selectedMeetings = meetings.filter((m) => selectedIds.has(m.id));
    const filtered = useFiltered(meetings, { query, owner, tag, sort, currentUserId });

    return (
        <div className="flex flex-col gap-4">
            {meetings.length > 0 && (
                <PastToolbar
                    query={query} onQueryChange={setQuery}
                    owner={owner} onOwnerChange={setOwner}
                    sort={sort} onSortChange={setSort}
                    showOwner={!!currentUserId}
                    onStartReport={meetings.length > 1 && !selectMode ? onStartReport : undefined}
                />
            )}
            {meetings.length > 0 && <TagChips tags={tags} tag={tag} onTagChange={setTag} />}
            {meetings.length > 0 && <TotalLine total={meetings.length} shown={filtered.length} />}
            {selectMode && (
                // Stays in view while picking down a long list.
                <div className={cx('sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-3 py-2 text-[var(--ui-text)] shadow-[var(--ui-shadow-float)]', TEXT_SM)} role="status" data-testid="meetings-report-bar">
                    <span className="min-w-0 flex-1">
                        {t('meetings_page.report_pick', 'Pick up to {max} meetings for the report ({selected} picked).', { selected: selectedIds.size, max: REPORT_MAX_NOTES })}
                    </span>
                    <Button size="sm" variant="primary" icon={Sparkles} disabled={selectedIds.size === 0} onClick={() => setReportOpen(true)}>
                        {t('meetings_page.report_write', 'Write report')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={exitSelectMode}>{t('meetings_page.cancel', 'Cancel')}</Button>
                </div>
            )}
            <LibraryBody
                t={t} meetings={meetings} filtered={filtered} loading={loading} error={error} onRetry={onRetry} onCapture={onCapture}
                isActive={(m) => selectMode && selectedIds.has(m.id)}
                onClickRow={(m) => (selectMode ? toggleSelected(m) : onOpen(m.id))}
                selectMode={selectMode}
                grouped={sort === 'recent' || sort === 'oldest'}
            />
            <ReportModal open={reportOpen} onClose={() => setReportOpen(false)} meetings={selectedMeetings} />
        </div>
    );
}

type T = ReturnType<typeof useTranslation>['t'];

/** The total, in the muted line under the toolbar (the page header carries no counts): "13 meetings", or "4 of 13 meetings" while filtering. */
function TotalLine({ total, shown }: { total: number; shown: number }) {
    const { t } = useTranslation();
    let text = total === 1 ? t('meetings_reach.total_one', '1 meeting') : t('meetings_reach.total_other', '{count} meetings', { count: total });
    if (shown !== total) text = t('meetings_reach.total_filtered', '{shown} of {total} meetings', { shown, total });
    // `meetings-count` is the ready marker the lesson runner waits for (it named the old rail's count).
    return <p className={cx('m-0 -mt-2 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="meetings-total"><span data-testid="meetings-count">{text}</span></p>;
}

function LibraryBody({ t, meetings, filtered, loading, error, onRetry, onCapture, isActive, onClickRow, selectMode, grouped }: {
    t: T; meetings: MeetingNote[]; filtered: MeetingNote[]; loading: boolean; error: Error | null;
    onRetry: () => Promise<void> | void; onCapture: () => void;
    isActive: (m: MeetingNote) => boolean; onClickRow: (m: MeetingNote) => void; selectMode: boolean;
    /** Newest or oldest first: the rows in date groups. */
    grouped: boolean;
}) {
    const { resolvedLocale } = useTranslation();
    if (loading && meetings.length === 0) {
        return (
            <div className="flex items-center justify-center py-12" role="status" aria-label={t('meetings_page.loading', 'Loading meetings…')}>
                <Loader2 className="size-5 animate-spin text-[var(--ui-text-subtle)]" aria-hidden="true" />
            </div>
        );
    }
    // A failed list load is not an empty library: "No meetings yet" would read as "your recordings are gone".
    if (error && meetings.length === 0) {
        return (
            <div className="flex flex-col items-center gap-3 px-4 py-12 text-center" role="alert">
                <AlertTriangle className="size-7 text-[var(--ui-danger)]" aria-hidden="true" />
                <p className={cx('m-0 font-semibold text-[var(--ui-text)]', TEXT_MD)}>{t('meetings.list_failed', 'Couldn’t load your meetings')}</p>
                <p className={cx('m-0 max-w-xs text-[var(--ui-text-muted)]', TEXT_SM)}>{messageOf(error, t('meetings.something_wrong', 'Something went wrong.'))}</p>
                <Button size="sm" onClick={() => { void onRetry(); }}>{t('meetings.try_again', 'Try again')}</Button>
            </div>
        );
    }
    if (meetings.length === 0) return <LibraryEmptyState onCapture={onCapture} />;
    if (filtered.length === 0) {
        return <p className={cx('m-0 py-10 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>{t('meetings.no_match', 'No meetings match your filters.')}</p>;
    }
    const row = (m: MeetingNote) => {
        const unusable = selectMode && (m.status === 'processing' || m.status === 'failed');
        return (
            <li key={m.id} className={unusable ? 'opacity-40' : undefined} title={unusable ? t('meetings.not_ready', 'This meeting is not ready yet') : undefined}>
                <MeetingRow meeting={m} active={isActive(m)} onClick={() => onClickRow(m)} selectMode={selectMode && !unusable} />
            </li>
        );
    };
    // Newest or oldest first: in date groups (Today, Yesterday, Earlier this week, then per month). Sorted by
    // length or title the dates would interleave, so the list is one run.
    if (!grouped) {
        return <ul className="m-0 flex list-none flex-col gap-0.5 p-0" aria-label={t('meetings_page.past', 'Past')}>{filtered.map(row)}</ul>;
    }
    return (
        <div className="flex flex-col gap-6" data-testid="meetings-groups">
            {groupByDate(filtered, t, resolvedLocale).map((group) => (
                <section key={group.key} aria-labelledby={`meetings-group-${group.key}`}>
                    <h2 id={`meetings-group-${group.key}`} className={cx('m-0 mb-1 flex items-center gap-2 px-3 font-semibold text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {group.label}
                        <span className="font-normal tabular-nums text-[var(--ui-text-subtle)]">{group.items.length}</span>
                    </h2>
                    <ul className="m-0 flex list-none flex-col gap-0.5 p-0" aria-label={group.label}>{group.items.map(row)}</ul>
                </section>
            ))}
        </div>
    );
}

function useFiltered(meetings: MeetingNote[], f: { query: string; owner: OwnerFilter; tag: string | null; sort: SortKey; currentUserId?: string | null }) {
    const { query, owner, tag, sort, currentUserId } = f;
    return useMemo(() => {
        let arr = meetings.slice();
        if (query) {
            const q = query.toLowerCase();
            arr = arr.filter((m) =>
                (m.title || '').toLowerCase().includes(q) ||
                String(m.fileName || '').toLowerCase().includes(q) ||
                (m.tags || []).some((x) => String(x).toLowerCase().includes(q)) ||
                String(m.transcriptSnippet || m.fullText || m.transcript || '').toLowerCase().includes(q),
            );
        }
        if (owner === 'mine') arr = arr.filter((m) => m.isOwner !== false && m.ownerId === currentUserId);
        if (owner === 'shared') arr = arr.filter((m) => m.ownerId && m.ownerId !== currentUserId);
        if (tag) arr = arr.filter((m) => (m.tags || []).includes(tag));
        const time = (m: MeetingNote) => new Date(String(m.createdAt)).getTime();
        if (sort === 'oldest') arr.sort((a, b) => time(a) - time(b));
        else if (sort === 'longest') arr.sort((a, b) => (b.durationSeconds || 0) - (a.durationSeconds || 0));
        else if (sort === 'title') arr.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
        else arr.sort((a, b) => time(b) - time(a));
        return arr;
    }, [meetings, query, owner, tag, sort, currentUserId]);
}
