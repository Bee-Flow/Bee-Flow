import { AlertTriangle, ArrowRight, Lock, Search, X } from 'lucide-react';
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { loadRecent, loadRecentItems, saveRecent, saveRecentItem, type RecentItem } from './searchRecents';
import { matchPlaces, searchPlaces, startPlaces, type SearchPlace } from './searchPlaces';
import { useAdminSearchPlaces } from './useAdminSearchPlaces';
import { PlaceRows, SearchStart } from './SearchStart';
import useTranslation from '../../hooks/useTranslation';
import type { TranslateFn } from '../../hooks/useTranslation';
import type { ChatScope, SearchAnswer } from '../../api/queries/shellSearch';
import type { SearchOverlayProps, EmptyStateProps } from './SearchOverlay.types';
import { ResultRow } from './ResultRow';
import { buildGroups, groupKeys, openableGroups, scopeCounts, SEARCH_GROUPS, targetOf } from './searchGroups';
import type { SearchGroupDef } from './searchGroups';
import type { SearchFilterKey, SearchGroupView, SearchRow, SearchTarget } from './searchGroups';
import { MIN_QUERY_LENGTH, useSearch } from './useSearch';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { IconButton } from '@/ui/IconButton';
import { useReturnFocus } from '@/ui/useReturnFocus';
import { projectOfPath, ScopeChips, WhereSwitch } from '../search/ScopeChips';
import type { SearchWhere } from '../search/ScopeChips';
import { searchPageAddress } from '../search/searchPageAddress';
import { openSearchTarget } from '../search/openTarget';

/**
 * The one search behind Ctrl/Cmd+K, in the hub, a project and Studio: GET
 * /api/search (server/routes/globalSearch.mts) over chats, meetings,
 * documents, projects, tasks, agents, Cowork assignments and the Studio
 * kinds (proposal 5.8).
 *
 *   - Always the same six scopes, each with its count (zeros included).
 *   - Each item once, with where it lives and when in its meta line, and the
 *     server's excerpt with the term highlighted.
 *   - Inside a project it starts on that project; one click widens it.
 *   - "Ask Bee" starts a chat with the words; "See all results" opens the page.
 *
 * It never says "nothing found" when the truth is "we could not look": a
 * failed request says search is unavailable, a kind the server could not
 * search is named above the list, an empty answer says what was searched, and
 * under encryption it says how many recent chats were read, with "Search older
 * chats" to read on.
 */

/** A list of section names in the reader's language. */
const groupNames = (keys: string[], t: TranslateFn) => SEARCH_GROUPS.filter((g) => keys.includes(g.key)).map((g) => t(g.labelKey, g.label)).join(', ');

export function SearchStatus({ t, failed, answer, loading, empty, query, openable }: {
    t: TranslateFn; failed: boolean; answer: SearchAnswer | null; loading: boolean; empty: boolean; query: string;
    /** The sections this person can open; the others are not named. Every section without it. */
    openable?: (group: SearchGroupDef) => boolean;
}) {
    if (failed) {
        return (
            <Notice testId="search-failed" icon>{t('search.failed', 'Search is not available right now. This is not an empty result: try again in a moment.')}</Notice>
        );
    }
    const failedGroups = groupKeys(answer?.errors, openable);
    return (
        <>
            {failedGroups.length > 0 && (
                <Notice testId="search-partial" icon>{t('search.partial', 'Could not search {groups}. The list below may be incomplete.', { groups: groupNames(failedGroups, t) })}</Notice>
            )}
            {query.length < MIN_QUERY_LENGTH && <Notice testId="search-min-chars">{t('search.min_chars', 'Type at least two characters')}</Notice>}
            {query.length >= MIN_QUERY_LENGTH && loading && !answer && <Notice testId="search-loading">{t('search.loading', 'Searching…')}</Notice>}
            {empty && (
                <EmptyState title={t('search.empty', 'Nothing found for "{q}"', { q: query })}>
                    <span data-testid="search-empty-where">{t('search.empty_where', 'Searched: {groups}.', { groups: groupNames(groupKeys(answer?.searched, openable), t) })}</span>
                </EmptyState>
            )}
        </>
    );
}

const Notice = ({ testId, icon = false, children }: { testId: string; icon?: boolean; children: React.ReactNode }) => (
    <div className="flex items-start gap-2 px-5 py-3 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]" data-testid={testId} role={icon ? 'status' : undefined}>
        {icon && <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-[var(--ui-warning)]" strokeWidth={1.75} aria-hidden="true" />}
        <span>{children}</span>
    </div>
);

/** Under encryption: how many recent chats were read, and the way to read older ones. */
export function ChatWindowNote({ t, scope, loading, failed, onOlder }: { t: TranslateFn; scope: ChatScope | null; loading: boolean; failed: boolean; onOlder: () => void }) {
    if (!scope?.encrypted || !scope.truncated) return null;
    return (
        <div className="flex items-center flex-wrap gap-2 px-5 py-2 text-[length:var(--ui-text-xs)] text-[var(--ui-text-muted)] border-b border-[var(--ui-border)]" data-testid="search-chat-window">
            <Lock className="w-3.5 h-3.5 flex-shrink-0 text-[var(--ui-text-subtle)]" strokeWidth={1.75} aria-hidden="true" />
            <span>{t('search.chats_window', 'Searched the text of your {count} most recent chats.', { count: scope.nextOffset })}</span>
            <button type="button" onClick={onOlder} disabled={loading} data-testid="search-older"
                className="px-2.5 h-7 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] hover:bg-[var(--ui-bg-subtle)] text-[var(--ui-text)] disabled:opacity-60">
                {loading ? t('search.searching_older', 'Searching older chats…') : t('search.search_older', 'Search older chats')}
            </button>
            {failed && <span className="text-[var(--ui-text-subtle)]">{t('search.older_failed', 'Older chats could not be searched right now.')}</span>}
        </div>
    );
}

export function ResultGroup({ t, view, query, selectedIdx, setSelectedIdx, open, openList, onNarrow }: {
    t: TranslateFn; view: SearchGroupView; query: string; selectedIdx: number;
    setSelectedIdx: (idx: number) => void; open: (row: SearchRow) => void; openList?: (page: string) => void;
    /** Shows this section alone, all of it (under "All" a long section shows its first few). */
    onNarrow?: (scope: SearchFilterKey) => void;
}) {
    const { def, rows } = view;
    const total = view.total ?? rows.length;
    const more = total > rows.length && onNarrow;
    return (
        <div className="mb-1" role="group" aria-label={t(def.labelKey, def.label)}>
            <div className="flex items-center justify-between px-3 pt-2 pb-1">
                <span className="text-[length:var(--ui-text-xs)] font-semibold text-[var(--ui-text-subtle)]">{t(def.labelKey, def.label)}</span>
                {more && (
                    <button type="button" onClick={() => onNarrow(def.scope)} data-testid={`search-more-${def.key}`}
                        className="text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]">
                        {t('search.show_all_count', 'Show all {count}', { count: total })}
                    </button>
                )}
                {!more && def.listPage && openList && (
                    <button type="button" onClick={() => openList(def.listPage as string)} data-testid={`search-all-${def.key}`}
                        className="text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]">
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

/** Keyboard: arrows move (through the rows, then "Ask Bee"), Enter opens, Escape closes. */
function useOverlayKeys({ isOpen, count, selectedIdx, setSelectedIdx, activate, onClose }: {
    isOpen: boolean; count: number; selectedIdx: number; setSelectedIdx: React.Dispatch<React.SetStateAction<number>>;
    activate: (idx: number) => void; onClose: () => void;
}) {
    useEffect(() => {
        if (!isOpen) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
            if (count === 0) return;
            if (e.key === 'ArrowDown') { e.preventDefault(); setSelectedIdx(i => Math.min(count - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setSelectedIdx(i => Math.max(0, i - 1)); }
            else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
                e.preventDefault();
                activate(selectedIdx);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isOpen, count, selectedIdx, setSelectedIdx, activate, onClose]);
}

/** Opening a row: the hub's own openers for chats and agents, a page for the rest. */
function useOpenTarget<A extends { id: string }>(props: SearchOverlayProps<A>) {
    const { onClose, onSelectResult, agents, onSelectAgent, onOpenThread, onNavigate } = props;
    return useCallback((target: SearchTarget | null) => {
        if (!target) return;
        onClose();
        openSearchTarget(target, { onSelectResult, agents, onSelectAgent, onOpenThread, onNavigate });
    }, [onClose, onSelectResult, agents, onSelectAgent, onOpenThread, onNavigate]);
}

/** The project the overlay opened in, and whether the search is still narrowed to it. */
function useWhere(isOpen: boolean) {
    // Read when the overlay opens (and when it mounts open).
    const [projectId, setProjectId] = useState<string | null>(() => (isOpen ? projectOfPath(window.location.pathname) : null));
    const [where, setWhere] = useState<SearchWhere>(() => (isOpen && projectOfPath(window.location.pathname) ? 'project' : 'everywhere'));
    useAdjustOnChange([isOpen], () => {
        if (!isOpen) return;
        const id = projectOfPath(window.location.pathname);
        setProjectId(id);
        setWhere(id ? 'project' : 'everywhere');
    });
    return { projectId, where, setWhere, project: projectId && where === 'project' ? projectId : null };
}

/** Under "All" a section shows this many rows, so every section is in sight; "Show all" opens its scope. */
const GROUP_CAP = 4;

/** The places the hub names for this person (in a host that names none, what everyone has), then the admin pages they get. */
function usePlaces<A extends { id: string }>({ places, isOpen }: SearchOverlayProps<A>) {
    const { t } = useTranslation();
    return useAdminSearchPlaces(isOpen, useMemo(() => places ?? searchPlaces(t), [places, t]));
}

/** The overlay's own state: the words, the chosen row and scope, the recent searches. */
function useOverlayState(isOpen: boolean) {
    const [query, setQuery] = useState('');
    const [selectedIdx, setSelectedIdx] = useState(0);
    const [recent, setRecent] = useState(loadRecent);
    const [items, setItems] = useState(loadRecentItems);
    const [scope, setScope] = useState<SearchFilterKey>('all');
    useAdjustOnChange([isOpen], () => {
        if (isOpen) { setRecent(loadRecent()); setItems(loadRecentItems()); }
        else { setQuery(''); setSelectedIdx(0); setScope('all'); }
    });
    return { query, setQuery, selectedIdx, setSelectedIdx, recent, setRecent, items, scope, setScope, trimmed: query.trim() };
}

type OverlayState = ReturnType<typeof useOverlayState>;

/** What a row, "See all results" and "Show all" do (no "Ask Bee" here). */
function useOverlayActions<A extends { id: string }>(props: SearchOverlayProps<A>, state: OverlayState, rows: SearchRow[], project: string | null, placeHits: SearchPlace[]) {
    const { onClose, onNavigate } = props;
    const { trimmed, scope, setRecent } = state;
    const openTarget = useOpenTarget(props);
    const remember = useCallback(() => { if (trimmed) setRecent(saveRecent(trimmed)); }, [trimmed, setRecent]);
    const open = useCallback((row: SearchRow) => { remember(); saveRecentItem(row.kind, row.hit); openTarget(targetOf(row.kind, row.hit)); }, [remember, openTarget]);
    const openItem = useCallback((item: RecentItem) => openTarget(targetOf(item.kind, item.hit)), [openTarget]);
    const go = useCallback((place: SearchPlace) => { onClose(); onNavigate?.(place.page); }, [onClose, onNavigate]);
    const openList = useCallback((page: string) => { onClose(); onNavigate?.(page); }, [onClose, onNavigate]);
    const seeAll = useCallback(() => { remember(); onClose(); onNavigate?.(searchPageAddress(trimmed, project, scope)); }, [remember, onClose, onNavigate, trimmed, project, scope]);
    // The keyboard order: the places a query names, then the rows.
    const activate = useCallback((idx: number) => {
        if (idx < placeHits.length) go(placeHits[idx]);
        else if (idx - placeHits.length < rows.length) open(rows[idx - placeHits.length]);
    }, [placeHits, rows, open, go]);
    return { open, openItem, go, openList, seeAll, activate };
}

function SearchOverlay<A extends { id: string }>(props: SearchOverlayProps<A>) {
    const { isOpen, onClose, onNavigate } = props;
    const { t } = useTranslation();
    const state = useOverlayState(isOpen);
    const { trimmed, scope, selectedIdx, setSelectedIdx } = state;
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const place = useWhere(isOpen);
    const search = useSearch(isOpen, trimmed, { project: place.project, toolbox: props.toolbox });
    // Escape or a pick gives the focus back to what opened the overlay (the Search field, or wherever Ctrl+K was pressed).
    useReturnFocus(isOpen);
    // The field takes the focus in the same commit that shows it: a letter typed straight after Ctrl+K lands in it.
    // A delayed focus (it used to be 30 ms) swallowed that first letter. The late call only catches a field that
    // the opening animation or another handler took the focus from.
    useLayoutEffect(() => {
        if (isOpen) inputRef.current?.focus({ preventScroll: true });
    }, [isOpen]);
    useEffect(() => {
        if (!isOpen) return undefined;
        const id = setTimeout(() => { if (document.activeElement !== inputRef.current) inputRef.current?.focus(); }, 30);
        return () => clearTimeout(id);
    }, [isOpen]);

    const groups = useMemo(() => buildGroups(search.answer, search.olderHits, scope, GROUP_CAP), [search.answer, search.olderHits, scope]);
    const rows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
    const { places, source: adminPlacesSource } = usePlaces(props);
    const placeHits = useMemo(() => (onNavigate && scope === 'all' ? matchPlaces(places, trimmed) : []), [onNavigate, scope, places, trimmed]);
    const offset = placeHits.length;
    const actions = useOverlayActions(props, state, rows, place.project, placeHits);
    useOverlayKeys({ isOpen, count: offset + rows.length, selectedIdx, setSelectedIdx, activate: actions.activate, onClose });
    useEffect(() => {
        const chosen = selectedIdx < offset ? `[data-place-idx="${selectedIdx}"]` : `[data-idx="${selectedIdx - offset}"]`;
        listRef.current?.querySelector(chosen)?.scrollIntoView?.({ block: 'nearest' });
    }, [selectedIdx, offset]);

    if (!isOpen) return null;
    const searched = !!search.answer && !search.answer.tooShort && !search.failed;
    // "See all results" is offered once there is something to see (it stood under "Nothing found" too).
    const showActions = trimmed.length >= MIN_QUERY_LENGTH && !!onNavigate && searched && rows.length > 0;
    return (
        <div
            className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[max(1rem,8vh)] pb-8 animate-fade-in bg-[var(--ui-scrim)]"
            onClick={onClose}
            role="dialog"
            aria-label={t('search.title', 'Search')}
            aria-modal="true"
        >
            <div className="w-[720px] max-w-full max-h-full flex flex-col rounded-[var(--ui-radius-xl)] bg-[var(--ui-bg-surface)] shadow-[var(--ui-shadow-float)] overflow-hidden" data-surface="opaque" onClick={e => e.stopPropagation()} data-testid="search-overlay">
                <OverlayInput t={t} state={state} inputRef={inputRef} rows={rows} offset={offset} onClose={onClose} />
                <OverlayFilters t={t} state={state} place={place} search={search} />
                {!search.failed && <ChatWindowNote t={t} scope={search.chatScope} loading={search.olderLoading} failed={search.olderFailed} onOlder={search.loadOlder} />}
                <div ref={listRef} className="flex-1 overflow-y-auto custom-scrollbar" id="search-results" role="listbox" aria-label={t('search.title', 'Search')}>
                    <OverlayResults t={t} state={state} search={search} groups={groups} rows={rows} searched={searched}
                        inputRef={inputRef} actions={actions} canNavigate={!!onNavigate} places={places} placeHits={placeHits} />
                </div>
                {showActions && (
                    <SearchActions t={t} onSeeAll={actions.seeAll} />
                )}
                {searched && <SearchFooter t={t} answer={search.answer} />}
                {adminPlacesSource}
            </div>
        </div>
    );
}

type SearchState = ReturnType<typeof useSearch>;

function OverlayInput({ t, state, inputRef, rows, offset, onClose }: {
    t: TranslateFn; state: OverlayState; inputRef: React.RefObject<HTMLInputElement | null>; rows: SearchRow[];
    /** How many places stand before the rows in the keyboard order. */
    offset: number; onClose: () => void;
}) {
    return (
        <div className="flex-shrink-0 flex items-center gap-3 px-4 h-14 border-b border-[var(--ui-border)]">
            <Search className="w-[18px] h-[18px] text-[var(--ui-text-subtle)] flex-shrink-0" aria-hidden="true" />
            <input
                ref={inputRef}
                type="text"
                value={state.query}
                onChange={(e) => { state.setQuery(e.target.value); state.setSelectedIdx(0); }}
                placeholder={t('find.placeholder', 'Search chats, meetings, documents, projects and tasks')}
                className="flex-1 min-w-0 bg-transparent border-none text-[length:var(--ui-text-lg)] text-[var(--ui-text)] placeholder-[var(--ui-text-subtle)] focus:ring-0 focus:outline-none"
                data-testid="search-input"
                aria-label={t('search.title', 'Search')}
                aria-controls="search-results"
                aria-activedescendant={rows[state.selectedIdx - offset] ? `search-result-${state.selectedIdx - offset}` : undefined}
            />
            <IconButton icon={X} label={t('search.close', 'Close search')} onClick={onClose} data-testid="search-close" />
        </div>
    );
}

/** In a project: where to search. With words: the six scopes and their counts. */
function OverlayFilters({ t, state, place, search }: { t: TranslateFn; state: OverlayState; place: ReturnType<typeof useWhere>; search: SearchState }) {
    const showScopes = !!state.trimmed && !search.failed;
    if (!place.projectId && !showScopes) return null;
    const projectName = search.answer?.scope?.project?.name ?? null;
    return (
        <div className="flex-shrink-0 flex flex-col gap-2 px-4 py-2.5 border-b border-[var(--ui-border)]" aria-label={t('find.filters_label', 'Where to look')} role="group">
            {place.projectId && <WhereSwitch projectName={projectName} value={place.where} onChange={(w) => { place.setWhere(w); state.setSelectedIdx(0); }} />}
            {showScopes && <ScopeChips counts={scopeCounts(search.answer, search.olderHits)} value={state.scope} onChange={(s) => { state.setScope(s); state.setSelectedIdx(0); }} />}
        </div>
    );
}

function OverlayResults({ t, state, search, groups, rows, searched, inputRef, actions, canNavigate, places, placeHits }: {
    t: TranslateFn; state: OverlayState; search: SearchState; groups: SearchGroupView[]; rows: SearchRow[]; searched: boolean;
    inputRef: React.RefObject<HTMLInputElement | null>; actions: ReturnType<typeof useOverlayActions>;
    /** Without navigation here the start is the recent searches alone, and no place is offered. */
    canNavigate: boolean; places: SearchPlace[]; placeHits: SearchPlace[];
}) {
    if (!state.trimmed) {
        if (!canNavigate && state.recent.length === 0) return <EmptyState title={t('search.start_title', 'Search everything you can open')} hint={t('find.start_hint', 'Chats, meetings, documents, projects, tasks, agents and assignments: titles and the words inside them.')} />;
        return <SearchStart t={t} items={canNavigate ? state.items : []} places={canNavigate ? startPlaces(places) : []} recent={state.recent}
            onOpenItem={actions.openItem} onGo={actions.go} onPickTerm={(term) => { state.setQuery(term); inputRef.current?.focus(); }} />;
    }
    const offset = placeHits.length;
    return (
        <>
            <PlaceRows t={t} places={placeHits} selectedIdx={state.selectedIdx} onGo={actions.go} onHover={state.setSelectedIdx} />
            {/* A place found is an answer: "Nothing found" under it would contradict it. */}
            <SearchStatus t={t} failed={search.failed} answer={search.answer} loading={search.loading} empty={searched && rows.length === 0 && offset === 0} query={state.trimmed} openable={openableGroups(places)} />
            {!search.failed && rows.length > 0 && (
                <div className="p-2 space-y-0.5">
                    {groups.map((view) => (
                        <ResultGroup key={view.def.key} t={t} view={view} query={state.trimmed} selectedIdx={state.selectedIdx - offset}
                            setSelectedIdx={(idx) => state.setSelectedIdx(idx + offset)} open={actions.open} openList={canNavigate ? actions.openList : undefined}
                            onNarrow={(scope) => { state.setScope(scope); state.setSelectedIdx(0); }} />
                    ))}
                </div>
            )}
        </>
    );
}

/** "See all results": the result page. */
function SearchActions({ t, onSeeAll }: { t: TranslateFn; onSeeAll: () => void }) {
    return (
        <div className="flex-shrink-0 border-t border-[var(--ui-border)] p-2">
            <button type="button" onClick={onSeeAll} data-testid="search-see-all"
                className="w-full flex items-center gap-3 px-3 py-2 rounded-[var(--ui-radius-md)] text-left text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]">
                <ArrowRight className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                {t('find.see_all', 'See all results')}
            </button>
        </div>
    );
}

/** When not every project was read, how many were. */
function SearchFooter({ t, answer }: { t: TranslateFn; answer: SearchAnswer | null }) {
    const projects = answer?.scope?.projects;
    if (!projects || projects.total <= projects.scanned) return null;
    return (
        <div className="flex-shrink-0 flex items-center justify-end gap-3 px-4 h-8 border-t border-[var(--ui-border)] text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)]">
            <span data-testid="search-projects-window">{t('search.projects_window', 'Searched your {count} most recent projects.', { count: projects.scanned })}</span>
        </div>
    );
}

const EmptyState = ({ title, hint, children }: EmptyStateProps) => (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6" data-testid="search-empty">
        <div className="w-10 h-10 rounded-full bg-[var(--ui-bg-subtle)] flex items-center justify-center mb-3">
            <Search className="w-4 h-4 text-[var(--ui-text-subtle)]" aria-hidden="true" />
        </div>
        <div className="text-[length:var(--ui-text-md)] font-medium text-[var(--ui-text-muted)]">{title}</div>
        {hint && <div className="text-[length:var(--ui-text-sm)] text-[var(--ui-text-subtle)] mt-1">{hint}</div>}
        {children && <div className="text-[length:var(--ui-text-sm)] text-[var(--ui-text-subtle)] mt-1">{children}</div>}
    </div>
);

export default SearchOverlay;
