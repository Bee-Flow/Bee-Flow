/** @jsxImportSource vue */
import type { TranslateFn } from '../../hooks/useTranslation';
import type { ChatScope } from '../../api/queries/shellSearch';
import { ResultRow } from './ResultRow';
import { groupOfRow, type SearchGroupView, type SearchFilterKey, type SearchRow } from './searchGroups';
import type { RecentItem } from './searchRecents';
import { SearchIcon } from './SearchIcon';
import { HEADING, ROW } from './searchStyles';

interface Matches {
    mode: 'matches';
    t: TranslateFn;
    groups: SearchGroupView[];
    query: string;
    onRowPrefixChange?: (prefix: string | null) => void;
    selectedIdx?: number;
    setSelectedIdx?: (idx: number) => void;
    open: (row: SearchRow) => void;
    openList?: (page: string) => void;
    onNarrow?: (scope: SearchFilterKey) => void;
}

interface Recent {
    mode: 'recent';
    t: TranslateFn;
    items: readonly RecentItem[];
    onOpen: (item: RecentItem) => void;
}

interface Terms {
    mode: 'terms';
    t: TranslateFn;
    recent: string[];
    onPick: (term: string) => void;
}

interface Older {
    mode: 'older';
    t: TranslateFn;
    scope: ChatScope;
    loading: boolean;
    failed: boolean;
    onOlder: () => void;
}

export type SearchModel = Matches | Recent | Terms | Older;

export function SearchViews({ model, prefix }: { model: SearchModel; prefix: string }) {
    if (model.mode === 'terms') return RecentSearches(model, prefix);
    if (model.mode === 'recent') return RecentItems(model, prefix);
    if (model.mode === 'older') return ChatWindowNote(model, prefix);
    return <>{model.groups.map(view => <ResultGroup key={view.def.key} view={view} model={model} prefix={prefix} />)}</>;
}

function RecentSearches({ t, recent, onPick }: Terms, prefix: string) {
    return (
        <div class="px-5 py-4">
            <div class="flex items-center gap-2 mb-3">
                <SearchIcon symbol={prefix + 'clock'} size="w-3.5 h-3.5 text-[var(--ui-text-subtle)]" />
                <span class="text-[length:var(--ui-text-xs)] font-semibold text-[var(--ui-text-subtle)]">{t('search.recent', 'Recent searches')}</span>
            </div>
            <div class="flex flex-wrap gap-2">
                {recent.map(term => (
                    <button key={term} type="button" onClick={() => onPick(term)}
                        class="inline-flex items-center gap-1.5 px-3 h-7 rounded-full bg-[var(--ui-bg-subtle)] border border-[var(--ui-border)] text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] transition-colors">
                        <SearchIcon symbol={prefix + 'search'} size="w-3 h-3 text-[var(--ui-text-subtle)]" />
                        {term}
                    </button>
                ))}
            </div>
        </div>
    );
}

/** What this person opened from the search before, newest first: one click back to it. */
function RecentItems({ t, items, onOpen }: Recent, prefix: string) {
    return (
        <div class="px-2 pt-2" role="group" aria-label={t('search.recent_items', 'Recently opened')} data-testid="search-recent-items">
            <div class={`${HEADING} flex items-center gap-2`}><SearchIcon symbol={prefix + 'history'} size="size-3.5" />{t('search.recent_items', 'Recently opened')}</div>
            {items.map((item) => {
                const group = groupOfRow(item.kind, item.hit);
                return (
                    <button key={`${item.kind}-${item.hit.id}`} type="button" onClick={() => onOpen(item)} class={ROW} data-testid={`search-recent-item-${item.hit.id}`}>
                        <SearchIcon symbol={prefix + (group?.key ?? 'search')} size="size-4 shrink-0 text-[var(--ui-text-muted)]" />
                        <span class="min-w-0 flex-1 truncate">{item.hit.name || t('search.untitled', 'Untitled')}</span>
                        {group && <span class="shrink-0 text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)]">{t(group.labelKey, group.label)}</span>}
                    </button>
                );
            })}
        </div>
    );
}

/** Under encryption: how many recent chats were read, and the way to read older ones. */
function ChatWindowNote({ t, scope, loading, failed, onOlder }: Older, prefix: string) {
    return (
        <div class="flex items-center flex-wrap gap-2 px-5 py-2 text-[length:var(--ui-text-xs)] text-[var(--ui-text-muted)] border-b border-[var(--ui-border)]" data-testid="search-chat-window">
            <SearchIcon symbol={prefix + 'lock'} size="w-3.5 h-3.5 flex-shrink-0 text-[var(--ui-text-subtle)]" />
            <span>{t('search.chats_window', 'Searched the text of your {count} most recent chats.', { count: scope.nextOffset })}</span>
            <button type="button" onClick={onOlder} disabled={loading} data-testid="search-older"
                class="px-2.5 h-7 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] hover:bg-[var(--ui-bg-subtle)] text-[var(--ui-text)] disabled:opacity-60">
                {loading ? t('search.searching_older', 'Searching older chats…') : t('search.search_older', 'Search older chats')}
            </button>
            {failed && <span class="text-[var(--ui-text-subtle)]">{t('search.older_failed', 'Older chats could not be searched right now.')}</span>}
        </div>
    );
}

function ResultGroup({ view, model, prefix }: { view: SearchGroupView; model: Matches; prefix: string }) {
    const { t, query, selectedIdx, setSelectedIdx, open, openList, onNarrow } = model;
    const { def, rows } = view;
    const { listPage } = def;
    const total = view.total ?? rows.length;
    const more = total > rows.length && onNarrow;
    return (
        <div class="mb-1" role="group" aria-label={t(def.labelKey, def.label)}>
            <div class="flex items-center justify-between px-3 pt-2 pb-1">
                <span class="text-[length:var(--ui-text-xs)] font-semibold text-[var(--ui-text-subtle)]">{t(def.labelKey, def.label)}</span>
                {more && (
                    <button type="button" onClick={() => onNarrow(def.scope)} data-testid={`search-more-${def.key}`}
                        class="text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]">
                        {t('search.show_all_count', 'Show all {count}', { count: total })}
                    </button>
                )}
                {!more && listPage && openList && (
                    <button type="button" onClick={() => openList(listPage)} data-testid={`search-all-${def.key}`}
                        class="text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]">
                        {t('search.show_all', 'Show all')}
                    </button>
                )}
            </div>
            {rows.map((row) => (
                <ResultRow
                    t={t}
                    key={`${row.kind}-${row.hit.id}`}
                    hit={row.hit}
                    kind={row.kind}
                    symbol={prefix + def.key}
                    query={query}
                    id={prefix + row.idx}
                    idx={row.idx}
                    selected={row.idx === selectedIdx}
                    select={() => open(row)}
                    hover={setSelectedIdx && (() => setSelectedIdx(row.idx))}
                />
            ))}
        </div>
    );
}
