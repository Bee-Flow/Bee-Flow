import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import type { AutomationRecord } from '../AutomationsOverview.types';
import type { OverviewSession } from './useOverviewSession';
import { COLUMN } from './AutomationsOverview.helpers';

const PAGE_SIZE = 50;
interface Selection {
    session: OverviewSession;
    scroller: RefObject<HTMLDivElement | null>;
    rows: AutomationRecord[];
    grouped: boolean;
    queryKey: string;
}

/** Page a sorted result, never the source of a filter's counts. Folder
 * groups and board lanes each need their full set of rows. */
export function useOverviewPage({ session, scroller, rows, grouped, queryKey }: Selection) {
    const { page, setPage } = session;
    const max = grouped ? 0 : Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1);
    const index = page.key === queryKey ? Math.min(max, page.index) : 0;
    const first = index * PAGE_SIZE;
    const last = Math.min(rows.length, first + PAGE_SIZE);
    const current = JSON.stringify([queryKey, index]);
    const previous = useRef(current);
    useLayoutEffect(() => {
        // First mount leaves the position restored from the editor alone.
        if (previous.current !== current) scroller.current?.scrollTo?.({ top: 0 });
        previous.current = current;
    }, [current, scroller]);

    return {
        visible: max > 0 ? rows.slice(first, last) : rows,
        pager: max > 0 ? <OverviewPages index={index} max={max} total={rows.length} first={first + 1} last={last}
            change={next => setPage({ key: queryKey, index: next })} /> : null,
    };
}

interface PageProps {
    index: number;
    max: number;
    total: number;
    first: number;
    last: number;
    change: (to: number) => void;
}

const iconButton = 'size-9 inline-flex items-center justify-center rounded-lg hover:enabled:bg-[var(--bg-tertiary)] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]';

function OverviewPages({ index, max, total, first, last, change }: PageProps) {
    const { t } = useTranslation();
    const pages = max + 1;
    return (
        <nav aria-label={t('automation_library.pages', 'Automation pages')} className="shrink-0 border-t border-[var(--border-default)]">
            <div className={`${COLUMN} px-4 @[55rem]/overview:px-6 py-1.5 flex items-center gap-2 text-[13px] text-[var(--text-secondary)] tabular-nums`}>
                <span className="mr-auto" role="status" aria-atomic="true">
                    {t('automation_library.page_summary', '{first}–{last} of {total} automations', { first, last, total })}
                </span>
                <button type="button" className={iconButton} aria-label={t('automation_library.previous_page', 'Previous page')} disabled={!index} onClick={() => change(index - 1)}>
                    <ChevronLeft size={16} aria-hidden="true" />
                </button>
                <select
                    value={index}
                    aria-label={t('automation_library.pages', 'Automation pages')}
                    onChange={event => change(Number(event.target.value))}
                    className="hidden @[38rem]/overview:block bg-[var(--bg-primary)] text-[var(--text-primary)] rounded-lg py-1.5 px-2 border border-[var(--border-default)]"
                >
                    {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>{t('automation_library.page_number', 'Page {page} of {pages}', { page: i + 1, pages })}</option>)}
                </select>
                <button type="button" className={iconButton} aria-label={t('automation_library.next_page', 'Next page')} disabled={index === max} onClick={() => change(index + 1)}>
                    <ChevronRight size={16} aria-hidden="true" />
                </button>
            </div>
        </nav>
    );
}

const BATCH_SIZE = 24;

interface BatchProps {
    batches?: OverviewSession['batches'];
    section: string;
    rows: AutomationRecord[];
    children: (rows: AutomationRecord[]) => ReactNode;
}

/** Bound the initial card count in a large lane or folder. Keep an expanded
 * lane expanded for the trip to an editor, just like its scroll position. */
export function CardBatch({ batches, section, rows, children }: BatchProps) {
    const { t } = useTranslation();
    const limit = batches?.sizes.get(section) ?? BATCH_SIZE;
    const next = useRef<{ host: HTMLElement; at: number } | null>(null);
    useLayoutEffect(() => {
        const request = next.current;
        if (!request) return;
        next.current = null;
        // The more button moved, or just disappeared. Resume at the first new
        // card instead of tabbing past the entire newly revealed set.
        const buttons = request.host.querySelectorAll<HTMLButtonElement>('[data-overview-action="open"]');
        buttons[request.at]?.focus();
    }, [limit]);
    if (!batches || rows.length <= limit) return children(rows);
    const count = Math.min(BATCH_SIZE, rows.length - limit);
    return (
        <>
            {children(rows.slice(0, limit))}
            <button
                type="button"
                className="col-span-full w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] hover:bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-[13px] font-medium min-h-10 focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
                onClick={event => {
                    const host = event.currentTarget.parentElement;
                    if (host) next.current = { host, at: limit };
                    batches.expand(section, limit + count);
                }}
            >
                {t('automation_library.more_results', 'Show {count} more', { count })}
            </button>
        </>
    );
}
