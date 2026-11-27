import { AlertTriangle, Clock, Lock, Search, X } from 'lucide-react';
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { loadRecent, saveRecent } from './searchRecents';
import useTranslation from '../../hooks/useTranslation';
import type { TranslateFn } from '../../hooks/useTranslation';
import type { ChatScope, SearchAnswer } from '../../api/queries/shellSearch';
import type { SearchOverlayProps, EmptyStateProps } from './SearchOverlay.types';
import { SearchOverlaySection } from './SearchOverlaySection';
import { ResultRow } from './ResultRow';
import { buildGroups, groupKeys, SEARCH_GROUPS, targetOf } from './searchGroups';
import type { SearchGroupView, SearchRow, SearchTarget } from './searchGroups';
import { MIN_QUERY_LENGTH, useSearch } from './useSearch';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';

/**
 * The one search behind Ctrl+K, in the hub, a project and Studio: GET
 * /api/search (server/routes/globalSearch.mts) over chats, documents,
 * projects, project items, meeting notes, agents, Cowork tasks and the Studio
 * kinds, grouped, each row opening where it lives.
 *
 * It never says "nothing found" when the truth is "we could not look": a
 * failed request says search is unavailable, a kind the server could not
 * search is named above the list, an empty answer says what was searched, and
 * under encryption it says how many recent chats were read, with "Search older
 * chats" to read on.
 */

/** A list of group names in the reader's language: "Chats, Documents and Projects" is not attempted; a comma list reads in both. */
const groupNames = (keys: string[], t: TranslateFn) => SEARCH_GROUPS.filter((g) => keys.includes(g.key)).map((g) => t(g.labelKey, g.label)).join(', ');

function SearchStatus({ t, failed, answer, loading, empty, query }: {
    t: TranslateFn; failed: boolean; answer: SearchAnswer | null; loading: boolean; empty: boolean; query: string;
}) {
    if (failed) {
        return (
            <Notice testId="search-failed" icon>{t('search.failed', 'Search is not available right now. This is not an empty result: try again in a moment.')}</Notice>
        );
    }
    const failedGroups = groupKeys(answer?.errors);
    return (
        <>
            {failedGroups.length > 0 && (
                <Notice testId="search-partial" icon>{t('search.partial', 'Could not search {groups}. The list below may be incomplete.', { groups: groupNames(failedGroups, t) })}</Notice>
            )}
            {query.length < MIN_QUERY_LENGTH && <Notice testId="search-min-chars">{t('search.min_chars', 'Type at least two characters')}</Notice>}
            {query.length >= MIN_QUERY_LENGTH && loading && !answer && <Notice testId="search-loading">{t('search.loading', 'Searching…')}</Notice>}
            {empty && (
                <EmptyState title={t('search.empty', 'Nothing found for "{q}"', { q: query })}>
                    <span data-testid="search-empty-where">{t('search.empty_where', 'Searched: {groups}.', { groups: groupNames(groupKeys(answer?.searched), t) })}</span>
                </EmptyState>
            )}
        </>
    );
}

const Notice = ({ testId, icon = false, children }: { testId: string; icon?: boolean; children: React.ReactNode }) => (
    <div className="flex items-start gap-2 px-5 py-3 text-[12px] text-[var(--text-secondary)]" data-testid={testId} role={icon ? 'status' : undefined}>
        {icon && <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-[var(--text-tertiary)]" strokeWidth={1.75} aria-hidden="true" />}
        <span>{children}</span>
    </div>
);

/** Under encryption: how many recent chats were read, and the way to read older ones. */
function ChatWindowNote({ t, scope, loading, failed, onOlder }: { t: TranslateFn; scope: ChatScope | null; loading: boolean; failed: boolean; onOlder: () => void }) {
    if (!scope?.encrypted || !scope.truncated) return null;
    return (
        <div className="flex items-center flex-wrap gap-2 px-5 py-2 text-[12px] text-[var(--text-secondary)] border-b border-[var(--border-subtle)]" data-testid="search-chat-window">
            <Lock className="w-3.5 h-3.5 flex-shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('search.chats_window', 'Searched the text of your {count} most recent chats.', { count: scope.nextOffset })}</span>
            <button type="button" onClick={onOlder} disabled={loading} data-testid="search-older"
                className="px-2.5 h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-secondary)] hover:bg-[var(--bg-tertiary)] text-[var(--text-primary)] disabled:opacity-60">
                {loading ? t('search.searching_older', 'Searching older chats…') : t('search.search_older', 'Search older chats')}
            </button>
            {failed && <span className="text-[var(--text-tertiary)]">{t('search.older_failed', 'Older chats could not be searched right now.')}</span>}
        </div>
    );
}

function ResultGroup({ t, view, query, selectedIdx, setSelectedIdx, open, openList }: {
    t: TranslateFn; view: SearchGroupView; query: string; selectedIdx: number;
    setSelectedIdx: (idx: number) => void; open: (row: SearchRow) => void; openList?: (page: string) => void;
}) {
    const { def, rows } = view;
    return (
        <div className="mb-1" role="group" aria-label={t(def.labelKey, def.label)}>
            <div className="flex items-center justify-between px-3 pt-2 pb-1">
                <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-tertiary)]">{t(def.labelKey, def.label)}</span>
                {def.listPage && openList && (
                    <button type="button" onClick={() => openList(def.listPage as string)} data-testid={`search-all-${def.key}`}
                        className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                        {t('search.show_all', 'Show all')}
                    </button>
                )}
            </div>
            {rows.map((row) => (
                <ResultRow
                    key={`${row.kind}-${row.hit.id}`}
                    hit={row.hit}
                    kind={row.kind}
                    group={def}
                    query={query}
                    idx={row.idx}
                    selected={row.idx === selectedIdx}
                    onSelect={() => open(row)}
                    onHover={() => setSelectedIdx(row.idx)}
                />
            ))}
        </div>
    );
}

function RecentSearches({ t, recent, onPick }: { t: TranslateFn; recent: string[]; onPick: (term: string) => void }) {
    return (
        <div className="px-5 py-5">
            <div className="flex items-center gap-2 mb-3">
                <Clock className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">{t('search.recent', 'Recent searches')}</span>
            </div>
            <div className="flex flex-wrap gap-2">
                {recent.map(term => (
                    <button key={term} type="button" onClick={() => onPick(term)}
                        className="inline-flex items-center gap-1.5 px-3 h-7 rounded-full bg-[var(--bg-tertiary)]/70 hover:bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors">
                        <Search className="w-3 h-3 text-[var(--text-tertiary)]" aria-hidden="true" />
                        {term}
                    </button>
                ))}
            </div>
        </div>
    );
}

/** Keyboard: arrows move, Enter opens, Escape closes. */
function useOverlayKeys({ isOpen, rows, selectedIdx, setSelectedIdx, open, onClose }: {
    isOpen: boolean; rows: SearchRow[]; selectedIdx: number; setSelectedIdx: React.Dispatch<React.SetStateAction<number>>;
    open: (row: SearchRow) => void; onClose: () => void;
}) {
    useEffect(() => {
        if (!isOpen) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
            if (rows.length === 0) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setSelectedIdx(i => Math.min(rows.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSelectedIdx(i => Math.max(0, i - 1)); }
            else if (e.key === 'Enter') {
                e.preventDefault();
                const row = rows[selectedIdx];
                if (row) open(row);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isOpen, rows, selectedIdx, setSelectedIdx, open, onClose]);
}

/** Opening a row: the hub's own openers for chats and agents, a page for the rest. */
function useOpenTarget<A extends { id: string }>(props: SearchOverlayProps<A>) {
    const { onClose, onSelectResult, agents, onSelectAgent, onOpenThread, onNavigate } = props;
    return useCallback((target: SearchTarget | null) => {
        if (!target) return;
        onClose();
        if (target.type === 'chat') onSelectResult(target.result);
        else if (target.type === 'thread') onOpenThread?.(target.thread);
        else if (target.type === 'page') onNavigate?.(target.page);
        else {
            const agent = agents?.find((a) => a.id === target.agentId);
            if (agent && onSelectAgent) onSelectAgent(agent);
        }
    }, [onClose, onSelectResult, agents, onSelectAgent, onOpenThread, onNavigate]);
}

function SearchOverlay<A extends { id: string }>(props: SearchOverlayProps<A>) {
    const { isOpen, onClose, onNavigate } = props;
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const [selectedIdx, setSelectedIdx] = useState(0);
    const [recent, setRecent] = useState(loadRecent);
    const [only, setOnly] = useState('all');
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const trimmed = query.trim();
    const search = useSearch(isOpen, trimmed);

    useAdjustOnChange([isOpen], () => {
        if (isOpen) setRecent(loadRecent());
        else { setQuery(''); setSelectedIdx(0); setOnly('all'); }
    });
    useEffect(() => {
        if (!isOpen) return undefined;
        const id = setTimeout(() => inputRef.current?.focus(), 30);
        return () => clearTimeout(id);
    }, [isOpen]);

    const allGroups = useMemo(() => buildGroups(search.answer, search.olderHits), [search.answer, search.olderHits]);
    // A filter on a group the new answer does not have falls back to All.
    const filter = only === 'all' || allGroups.some((g) => g.def.key === only) ? only : 'all';
    const groups = useMemo(() => buildGroups(search.answer, search.olderHits, filter), [search.answer, search.olderHits, filter]);
    const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);

    const openTarget = useOpenTarget(props);
    const open = useCallback((row: SearchRow) => {
        if (trimmed) setRecent(saveRecent(trimmed));
        openTarget(targetOf(row.kind, row.hit));
    }, [trimmed, openTarget]);
    const openList = useCallback((page: string) => { onClose(); onNavigate?.(page); }, [onClose, onNavigate]);

    useOverlayKeys({ isOpen, rows, selectedIdx, setSelectedIdx, open, onClose });
    useEffect(() => {
        listRef.current?.querySelector(`[data-idx="${selectedIdx}"]`)?.scrollIntoView?.({ block: 'nearest' });
    }, [selectedIdx]);

    if (!isOpen) return null;

    const searched = !!search.answer && !search.answer.tooShort;
    const showStart = !trimmed;
    return (
        <div
            className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[max(2rem,8vh)] pb-8 animate-fade-in [background:color-mix(in_srgb,var(--bg-primary,#0f172a)_55%,rgba(15,23,42,0.45))] [backdrop-filter:blur(8px)] [-webkit-backdrop-filter:blur(8px)]"
            onClick={onClose}
            role="dialog"
            aria-label={t('search.title', 'Search')}
            aria-modal="true"
        >
            <div className="w-[720px] max-w-[95vw] max-h-full flex flex-col rounded-2xl shadow-2xl overflow-hidden" data-surface="opaque" onClick={e => e.stopPropagation()} data-testid="search-overlay">
                <div className="flex-shrink-0 flex items-center gap-3 px-5 h-16 border-b border-[var(--border-subtle)]">
                    <Search className="w-[18px] h-[18px] text-[var(--text-tertiary)] flex-shrink-0" aria-hidden="true" />
                    <input
                        ref={inputRef}
                        type="text"
                        value={query}
                        onChange={(e) => { setQuery(e.target.value); setSelectedIdx(0); }}
                        placeholder={t('search.placeholder', 'Search chats, documents, projects…')}
                        className="flex-1 bg-transparent border-none text-[16px] text-[var(--text-primary)] placeholder-[var(--text-tertiary)] focus:ring-0 focus:outline-none"
                        data-testid="search-input"
                        aria-label={t('search.title', 'Search')}
                        aria-controls="search-results"
                        aria-activedescendant={rows[selectedIdx] ? `search-result-${selectedIdx}` : undefined}
                    />
                    <button type="button" onClick={onClose} data-testid="search-close"
                        className="p-1.5 rounded-md hover:bg-[var(--bg-tertiary)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
                        aria-label={t('search.close', 'Close search')}>
                        <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                </div>

                {!search.failed && <SearchOverlaySection groups={allGroups} value={filter} onChange={(v) => { setOnly(v); setSelectedIdx(0); }} />}
                {!search.failed && <ChatWindowNote t={t} scope={search.chatScope} loading={search.olderLoading} failed={search.olderFailed} onOlder={search.loadOlder} />}

                <div ref={listRef} className="flex-1 overflow-y-auto custom-scrollbar" id="search-results" role="listbox" aria-label={t('search.title', 'Search')}>
                    {showStart ? (
                        recent.length > 0
                            ? <RecentSearches t={t} recent={recent} onPick={(term) => { setQuery(term); inputRef.current?.focus(); }} />
                            : <EmptyState title={t('search.start_title', 'Search everything you can open')} hint={t('search.start_hint', 'Chats, documents, projects, meetings, agents and assignments.')} />
                    ) : (
                        <>
                            <SearchStatus t={t} failed={search.failed} answer={search.answer} loading={search.loading} empty={searched && rows.length === 0} query={trimmed} />
                            {!search.failed && rows.length > 0 && (
                                <div className="p-2 space-y-0.5">
                                    {groups.map((view) => (
                                        <ResultGroup key={view.def.key} t={t} view={view} query={trimmed} selectedIdx={selectedIdx}
                                            setSelectedIdx={setSelectedIdx} open={open} openList={onNavigate ? openList : undefined} />
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </div>

                {searched && !search.failed && <SearchFooter t={t} answer={search.answer} count={rows.length} />}
            </div>
        </div>
    );
}

/** How many results, and when not every project was read, how many were. */
function SearchFooter({ t, answer, count }: { t: TranslateFn; answer: SearchAnswer | null; count: number }) {
    const projects = answer?.scope?.projects;
    return (
        <div className="flex-shrink-0 flex items-center justify-end gap-3 px-4 h-9 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)]/30 text-[11px] text-[var(--text-tertiary)]">
            {projects && projects.total > projects.scanned && (
                <span data-testid="search-projects-window">{t('search.projects_window', 'Searched your {count} most recent projects.', { count: projects.scanned })}</span>
            )}
            <span>{count === 1 ? t('search.result_count', '{count} result', { count }) : t('search.result_count_plural', '{count} results', { count })}</span>
        </div>
    );
}

const EmptyState = ({ title, hint, children }: EmptyStateProps) => (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6" data-testid="search-empty">
        <div className="w-10 h-10 rounded-full bg-[var(--bg-secondary)] flex items-center justify-center mb-3">
            <Search className="w-4 h-4 text-[var(--text-tertiary)]" aria-hidden="true" />
        </div>
        <div className="text-sm font-medium text-[var(--text-secondary)]">{title}</div>
        {hint && <div className="text-xs text-[var(--text-tertiary)] mt-1">{hint}</div>}
        {children && <div className="text-xs text-[var(--text-tertiary)] mt-1">{children}</div>}
    </div>
);

export default SearchOverlay;
