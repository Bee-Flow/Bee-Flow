import { useState } from 'react';
import { ArrowUpDown, Check, Search, Sparkles } from 'lucide-react';
import { Button } from '@/ui/Button';
import { Menu } from '@/ui/Menu';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import useTranslation from '@/hooks/useTranslation';

/**
 * The toolbar of the Past meetings (redesign 5.6, parity round 2026-11-28): one row with the filter field, whose
 * meetings (All, Mine, Shared with me: one click, as the old rail's chips were), Sort, and "Select for report", the
 * way into the AI report across meetings that the old rail showed as a chip. Under it the tags as chips with their
 * counts: the most used ones visible, the rest behind "+N", the chosen one always shown so it can be switched off.
 */
export type OwnerFilter = 'all' | 'mine' | 'shared';
export type SortKey = 'recent' | 'oldest' | 'longest' | 'title';

export interface TagCount {
    tag: string;
    count: number;
}

interface PastToolbarProps {
    query: string;
    onQueryChange: (q: string) => void;
    owner: OwnerFilter;
    onOwnerChange: (o: OwnerFilter) => void;
    sort: SortKey;
    onSortChange: (s: SortKey) => void;
    /** Without a signed-in id there is no "mine": the whose filter is left out. */
    showOwner: boolean;
    /** Starts picking meetings for the AI report; absent while there is nothing to compare. */
    onStartReport?: () => void;
}

const SORTS: readonly SortKey[] = ['recent', 'oldest', 'longest', 'title'];

export default function PastToolbar({ query, onQueryChange, owner, onOwnerChange, sort, onSortChange, showOwner, onStartReport }: PastToolbarProps) {
    const { t } = useTranslation();
    const sortLabel: Record<SortKey, string> = {
        recent: t('meetings_page.sort_recent', 'Newest first'),
        oldest: t('meetings_page.sort_oldest', 'Oldest first'),
        longest: t('meetings_page.sort_longest', 'Longest first'),
        title: t('meetings_page.sort_title', 'By title'),
    };
    return (
        <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label={t('meetings_page.toolbar', 'Find a meeting')}>
            <label className="relative flex min-w-[220px] flex-1 items-center">
                <span className="sr-only">{t('meetings_page.filter_label', 'Filter meetings')}</span>
                <Search className="pointer-events-none absolute left-3 size-4 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                <input
                    type="search"
                    value={query}
                    onChange={(e) => onQueryChange(e.target.value)}
                    placeholder={t('meetings_page.filter_placeholder', 'Filter by title, tag or what was said…')}
                    className={cx(
                        'h-[var(--ui-height-control)] w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] pl-9 pr-3 text-[var(--ui-text)] placeholder:text-[var(--ui-text-subtle)]',
                        'transition-colors focus:bg-[var(--ui-bg-surface)] hover:border-[var(--ui-border-strong)]',
                        FOCUS_RING, TEXT_MD,
                    )}
                />
            </label>
            {showOwner && (
                <SegmentedControl<OwnerFilter>
                    label={t('meetings_page.home_filter', 'Whose meetings')}
                    value={owner}
                    onChange={onOwnerChange}
                    options={[
                        { id: 'all', label: t('meetings_v2.whose_all', 'All') },
                        { id: 'mine', label: t('meetings_v2.whose_mine', 'Mine') },
                        { id: 'shared', label: t('meetings_page.home_shared', 'Shared with me') },
                    ]}
                />
            )}
            <Menu
                label={t('meetings_v2.sort_named', 'Sort: {name}', { name: sortLabel[sort] })}
                icon={ArrowUpDown}
                button={{ variant: 'ghost', size: 'sm' }}
                items={SORTS.map((id) => ({ id, label: sortLabel[id], icon: id === sort ? Check : undefined, onSelect: () => onSortChange(id) }))}
            />
            {onStartReport && (
                <Button size="sm" variant="ghost" icon={Sparkles} onClick={onStartReport} data-testid="meetings-start-report">
                    {t('meetings_v2.select_for_report', 'Select for report')}
                </Button>
            )}
        </div>
    );
}

/** How many tags show before "+N more". */
export const VISIBLE_TAGS = 6;

/**
 * The tags as one-click chips with their counts (the old rail's chips): most used first, the chosen tag always
 * visible, the rest behind "+N more" (and "Fewer" folds them back).
 */
export function TagChips({ tags, tag, onTagChange }: { tags: readonly TagCount[]; tag: string | null; onTagChange: (tag: string | null) => void }) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const listed = [...tags].filter((x) => x && x.tag).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    // A chosen tag the vocabulary no longer lists stays, with 0, so the filter can be switched off.
    if (tag && !listed.some((x) => x.tag === tag)) listed.push({ tag, count: 0 });
    if (listed.length === 0) return null;
    let shown = expanded ? listed : listed.slice(0, VISIBLE_TAGS);
    if (tag && !shown.some((x) => x.tag === tag)) shown = [...shown.slice(0, VISIBLE_TAGS - 1), listed.find((x) => x.tag === tag) as TagCount];
    const hidden = listed.length - shown.length;
    return (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('meetings_page.tag_filter', 'Tag')} data-testid="meetings-tag-chips">
            {shown.map((x) => {
                const on = tag === x.tag;
                return (
                    <button
                        key={x.tag}
                        type="button"
                        aria-pressed={on}
                        onClick={() => onTagChange(on ? null : x.tag)}
                        className={cx(
                            'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 font-medium transition-colors',
                            on
                                ? 'border-[var(--ui-text)] bg-[var(--ui-bg-selected)] text-[var(--ui-text)]'
                                : 'border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-[var(--ui-text-muted)] hover:border-[var(--ui-border-strong)] hover:text-[var(--ui-text)]',
                            FOCUS_RING, TEXT_SM,
                        )}
                    >
                        <span className="text-[var(--ui-text-subtle)]" aria-hidden="true">#</span>
                        {x.tag}
                        {x.count > 0 && <span className={cx('tabular-nums text-[var(--ui-text-subtle)]', TEXT_XS)}>{x.count}</span>}
                    </button>
                );
            })}
            {hidden > 0 && (
                <button type="button" onClick={() => setExpanded(true)} data-testid="meetings-more-tags"
                    className={cx('h-7 rounded-full px-2.5 text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]', FOCUS_RING, TEXT_SM)}>
                    {t('meetings_v2.more_tags', '+{count} more', { count: hidden })}
                </button>
            )}
            {expanded && listed.length > VISIBLE_TAGS && (
                <button type="button" onClick={() => setExpanded(false)}
                    className={cx('h-7 rounded-full px-2.5 text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]', FOCUS_RING, TEXT_SM)}>
                    {t('meetings_v2.fewer_tags', 'Fewer')}
                </button>
            )}
        </div>
    );
}
