import { Search } from 'lucide-react';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import useTranslation from '@/hooks/useTranslation';

/**
 * The one toolbar row of the Meetings list (redesign 5.6): a filter field,
 * then Home (all, mine, shared with me), Tag and Sort. Tags are a filter here,
 * no longer a row of chips with counts; the counts stay in the options.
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
    tag: string | null;
    onTagChange: (tag: string | null) => void;
    tags: readonly TagCount[];
    sort: SortKey;
    onSortChange: (s: SortKey) => void;
    /** Without a signed-in id there is no "mine": the Home filter is left out. */
    showOwner: boolean;
}

const CONTROL = cx(
    'h-[var(--ui-height-control-sm)] rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-2 text-[var(--ui-text)]',
    FOCUS_RING,
    TEXT_MD,
);

export default function PastToolbar({ query, onQueryChange, owner, onOwnerChange, tag, onTagChange, tags, sort, onSortChange, showOwner }: PastToolbarProps) {
    const { t } = useTranslation();
    // A selected tag the vocabulary no longer lists stays selectable, so it can be switched off.
    const listed = [...tags].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    const options = tag && !tags.some((x) => x.tag === tag) ? [...listed, { tag, count: 0 }] : listed;
    return (
        <>
            <label className="relative flex min-w-[200px] flex-1 items-center">
                <span className="sr-only">{t('meetings_page.filter_label', 'Filter meetings')}</span>
                <Search className="pointer-events-none absolute left-2.5 size-4 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                <input
                    type="search"
                    value={query}
                    onChange={(e) => onQueryChange(e.target.value)}
                    placeholder={t('meetings_page.filter_placeholder', 'Filter by title, tag or what was said…')}
                    className={cx(CONTROL, 'w-full pl-8')}
                />
            </label>
            {showOwner && (
                <select aria-label={t('meetings_page.home_filter', 'Whose meetings')} value={owner} onChange={(e) => onOwnerChange(e.target.value as OwnerFilter)} className={CONTROL}>
                    <option value="all">{t('meetings_page.home_all', 'All meetings')}</option>
                    <option value="mine">{t('meetings_page.home_mine', 'My meetings')}</option>
                    <option value="shared">{t('meetings_page.home_shared', 'Shared with me')}</option>
                </select>
            )}
            {options.length > 0 && (
                <select aria-label={t('meetings_page.tag_filter', 'Tag')} value={tag ?? ''} onChange={(e) => onTagChange(e.target.value || null)} className={CONTROL}>
                    <option value="">{t('meetings_page.tag_all', 'All tags')}</option>
                    {options.map((x) => (
                        <option key={x.tag} value={x.tag}>{x.count > 0 ? `${x.tag} (${x.count})` : x.tag}</option>
                    ))}
                </select>
            )}
            <select aria-label={t('meetings_page.sort', 'Sort')} value={sort} onChange={(e) => onSortChange(e.target.value as SortKey)} className={CONTROL}>
                <option value="recent">{t('meetings_page.sort_recent', 'Newest first')}</option>
                <option value="oldest">{t('meetings_page.sort_oldest', 'Oldest first')}</option>
                <option value="longest">{t('meetings_page.sort_longest', 'Longest first')}</option>
                <option value="title">{t('meetings_page.sort_title', 'By title')}</option>
            </select>
        </>
    );
}
