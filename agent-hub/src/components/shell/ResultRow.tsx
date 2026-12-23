/** @jsxImportSource vue */
import { highlightSnippet, MARK_STYLE } from './searchHighlight';
import { isImageAvatar, resolveAvatarSrc } from '../../utils/agentAvatar';
import { formatRelativeDate } from '../../utils/dateFormatters';
import { SearchIcon } from './SearchIcon';
import type { TranslateFn } from '../../hooks/useTranslation';
import type { SearchHit } from '../../api/queries/shellSearch';

interface ResultRowProps {
    t: TranslateFn;
    hit: SearchHit;
    kind: string;
    symbol: string;
    select: () => void;
    query: string;
    idx: number;
    selected: boolean;
    hover?: () => void;
}
const formatDate = (dateStr: string | number | Date | null, t: TranslateFn) => formatRelativeDate(dateStr, {
    fallbackOptions: { year: 'numeric', month: 'short', day: 'numeric' },
    words: {
        today: t('search.day_today', 'Today'),
        yesterday: t('search.day_yesterday', 'Yesterday'),
        daysAgo: (count) => t('search.days_ago', '{count}d ago', { count }),
    },
});

/**
 * The meta line under the title: what it is when the section does not say
 * it, where it lives (the project, once), and when it last changed.
 */
function metaOf(kind: string, hit: SearchHit, t: TranslateFn): string {
    const parts: string[] = [];
    if (kind === 'chats') parts.push(hit.agentName || t('search.chat', 'Chat'));
    if (kind === 'projectChats') parts.push(t('find.team_chat', 'Team chat'));
    if (kind === 'projectItems' && hit.itemType === 'file') parts.push(t('search.item.file', 'File'));
    if (kind === 'meetingNotes' && hit.matchIn === 'transcript') parts.push(t('find.match.transcript', 'In the transcript'));
    if (kind === 'meetingNotes' && hit.matchIn === 'notes') parts.push(t('find.match.notes', 'In the notes'));
    if (hit.projectName) parts.push(hit.projectName);
    if (hit.updatedAt) parts.push(formatDate(hit.updatedAt, t));
    return parts.join(' · ');
}

/** The line under the title: the server's excerpt, or for a chat found by its title, that it was. */
function snippetOf(kind: string, hit: SearchHit, t: TranslateFn): string {
    if (hit.snippet) return hit.snippet;
    if ((kind === 'chats' || kind === 'projectChats') && hit.matchRole === 'title') return t('search.title_match', 'Found in the title');
    return '';
}

function RowIcon({ kind, hit, symbol }: Pick<ResultRowProps, 'kind' | 'hit' | 'symbol'>) {
    const avatar = kind === 'agents' ? hit.avatar : (kind === 'chats' ? hit.agentAvatar : null);
    if (avatar && isImageAvatar(avatar)) {
        return (
            <div class="w-8 h-8 rounded-lg overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
                <img src={resolveAvatarSrc(avatar)} alt="" class="w-full h-full object-contain" />
            </div>
        );
    }
    if (avatar) {
        return <div class="w-8 h-8 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] flex items-center justify-center text-base leading-none">{avatar}</div>;
    }
    return (
        <div class="w-8 h-8 rounded-lg bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-secondary)]">
            <SearchIcon symbol={symbol} size="w-4 h-4" />
        </div>
    );
}

export const ResultRow = ({ t, hit, kind, symbol, query, idx, selected, select, hover }: ResultRowProps) => {
    const meta = metaOf(kind, hit, t);
    const snippet = snippetOf(kind, hit, t);
    return (
        <button
            type="button"
            id={`search-result-${idx}`}
            data-idx={idx}
            data-testid={`search-result-${hit.id}`}
            role="option"
            aria-selected={selected}
            onClick={select}
            onMouseenter={hover}
            class={`w-full text-left px-3 py-2.5 rounded-[var(--ui-radius-md)] transition-colors flex gap-3 focus-visible:outline-2 focus-visible:outline-[color:var(--ui-focus)] ${selected ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-subtle)]'}`}
        >
            <div class="flex-shrink-0 mt-0.5"><RowIcon kind={kind} hit={hit} symbol={symbol} /></div>
            <div class="flex-1 min-w-0">
                <div class="flex items-baseline gap-2 min-w-0">
                    <span class="min-w-0 truncate text-[length:var(--ui-text-md)] font-medium text-[var(--ui-text)]">{hit.name || t('search.untitled', 'Untitled')}</span>
                    {meta && <span class="ml-auto max-w-[55%] flex-shrink-0 truncate text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)]" data-testid="search-result-meta">{meta}</span>}
                </div>
                {snippet && (
                    <div
                        class="mt-0.5 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)] line-clamp-2"
                    >
                        {highlightSnippet(snippet, query).map((text, i) => i % 2
                            ? <mark style={MARK_STYLE}>{text}</mark>
                            : text)}
                    </div>
                )}
            </div>
        </button>
    );
};
