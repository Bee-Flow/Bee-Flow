import { useCallback, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { LibraryPage } from '@/ui/PageTemplates';
import { PageHeader } from '@/ui/PageHeader';
import type { SearchHit, SearchScopeKey } from '@/api/queries/shellSearch';
import { buildGroups, scopeCounts, targetOf } from '../shell/searchGroups';
import type { SearchGroupView, SearchRow } from '../shell/searchGroups';
import { MIN_QUERY_LENGTH, useSearch } from '../shell/useSearch';
import { ChatWindowNote, ResultGroup, SearchStatus } from '../shell/SearchOverlay';
import { ScopeChips, WhereSwitch } from './ScopeChips';
import type { SearchWhere } from './ScopeChips';
import { readSearchPageAddress, searchPageAddress } from './searchPageAddress';
import { openSearchTarget } from './openTarget';
import type { SearchOpeners } from './openTarget';

/**
 * "See all results" (proposal 5.8): the search as a Library page at
 * /app/search?q=…[&project=…][&scope=…], with room for every match (up to
 * PAGE_LIMIT per kind) and filters for kind (the six scopes), where it lives
 * and when it last changed. The address follows the page, so a result list
 * can be linked and survives a reload.
 */

/** Hits per kind the page asks for. */
const PAGE_LIMIT = 50;

type DateFilter = 'any' | 'week' | 'month' | 'year';
const DAYS: Record<Exclude<DateFilter, 'any'>, number> = { week: 7, month: 31, year: 366 };
/** Where an item lives: anywhere, outside any project, or one project by id. */
type HomeFilter = 'any' | 'none' | string;

/** Rows kept by the home and date filters, renumbered for the list. */
export function filterViews(views: SearchGroupView[], home: HomeFilter, date: DateFilter, now = Date.now()): SearchGroupView[] {
    const since = date === 'any' ? null : now - DAYS[date] * 86_400_000;
    const keep = (hit: SearchHit) => {
        if (home === 'none' && hit.projectId) return false;
        if (home !== 'any' && home !== 'none' && hit.projectId !== home) return false;
        if (since !== null) {
            const at = hit.updatedAt ? Date.parse(hit.updatedAt) : NaN;
            if (!Number.isFinite(at) || at < since) return false;
        }
        return true;
    };
    let idx = 0;
    const out: SearchGroupView[] = [];
    for (const view of views) {
        const rows = view.rows.filter((r) => keep(r.hit)).map((r) => ({ ...r, idx: idx++ }));
        if (rows.length) out.push({ def: view.def, rows });
    }
    return out;
}

/** The projects the results live in, for the "Where" filter. */
function homesOf(views: SearchGroupView[]): Array<{ id: string; name: string }> {
    const seen = new Map<string, string>();
    for (const view of views) for (const { hit } of view.rows) if (hit.projectId && hit.projectName) seen.set(hit.projectId, hit.projectName);
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

const SELECT = 'h-[var(--ui-height-control-sm)] rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-2 text-[length:var(--ui-text-sm)] text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[color:var(--ui-focus)]';

function Filters({ t, homes, home, setHome, date, setDate }: {
    t: TranslateFn; homes: Array<{ id: string; name: string }>; home: HomeFilter; setHome: (h: HomeFilter) => void; date: DateFilter; setDate: (d: DateFilter) => void;
}) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]">
                {t('find.page.where', 'Where')}
                <select className={SELECT} value={home} onChange={(e) => setHome(e.target.value)} data-testid="search-page-home">
                    <option value="any">{t('find.page.where_any', 'Anywhere')}</option>
                    <option value="none">{t('find.page.where_none', 'Not in a project')}</option>
                    {homes.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                </select>
            </label>
            <label className="flex items-center gap-1.5 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]">
                {t('find.page.when', 'Changed')}
                <select className={SELECT} value={date} onChange={(e) => setDate(e.target.value as DateFilter)} data-testid="search-page-date">
                    <option value="any">{t('find.page.when_any', 'Any time')}</option>
                    <option value="week">{t('find.page.when_week', 'Past week')}</option>
                    <option value="month">{t('find.page.when_month', 'Past month')}</option>
                    <option value="year">{t('find.page.when_year', 'Past year')}</option>
                </select>
            </label>
        </div>
    );
}

/** The page's own address, kept in step with what it shows (replace: refining is not a new step back). */
function useAddressState() {
    const initial = useMemo(() => readSearchPageAddress(typeof window === 'undefined' ? '' : window.location.search), []);
    const [query, setQueryState] = useState(initial.query);
    const [scope, setScopeState] = useState<SearchScopeKey>(initial.scope);
    const [where, setWhereState] = useState<SearchWhere>(initial.project ? 'project' : 'everywhere');
    const write = useCallback((q: string, project: string | null, s: SearchScopeKey) => {
        try { window.history.replaceState(window.history.state, '', searchPageAddress(q, project, s)); } catch { /* an address that cannot be written keeps the old one */ }
    }, []);
    const project = where === 'project' ? initial.project : null;
    return {
        initialProject: initial.project, query, scope, where, project,
        setQuery: (q: string) => { setQueryState(q); write(q.trim(), project, scope); },
        setScope: (s: SearchScopeKey) => { setScopeState(s); write(query.trim(), project, s); },
        setWhere: (w: SearchWhere) => { setWhereState(w); write(query.trim(), w === 'project' ? initial.project : null, scope); },
    };
}

export default function SearchResultsPage<A extends { id: string }>(openers: SearchOpeners<A>) {
    const { t } = useTranslation();
    const addr = useAddressState();
    const [home, setHome] = useState<HomeFilter>('any');
    const [date, setDate] = useState<DateFilter>('any');
    const trimmed = addr.query.trim();
    const search = useSearch(true, trimmed, { project: addr.project, limit: PAGE_LIMIT });
    const all = useMemo(() => buildGroups(search.answer, search.olderHits, addr.scope), [search.answer, search.olderHits, addr.scope]);
    const views = useMemo(() => filterViews(all, home, date), [all, home, date]);
    const rows = views.reduce((n, v) => n + v.rows.length, 0);
    const open = useCallback((row: SearchRow) => openSearchTarget(targetOf(row.kind, row.hit), openers), [openers]);
    const searched = !!search.answer && !search.answer.tooShort && !search.failed;
    const projectName = search.answer?.scope?.project?.name ?? null;

    const toolbar = (
        <div className="flex w-full flex-col gap-3">
            <label className="flex h-[var(--ui-height-control)] w-full items-center gap-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 focus-within:outline-2 focus-within:outline-[color:var(--ui-focus)]">
                <Search className="size-4 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                <input type="search" value={addr.query} onChange={(e) => addr.setQuery(e.target.value)} aria-label={t('search.title', 'Search')}
                    placeholder={t('find.placeholder', 'Search chats, meetings, documents, projects and tasks')} data-testid="search-page-input"
                    className="min-w-0 flex-1 border-none bg-transparent text-[length:var(--ui-text-md)] text-[var(--ui-text)] outline-none placeholder:text-[var(--ui-text-subtle)]" />
            </label>
            {addr.initialProject && <WhereSwitch projectName={projectName} value={addr.where} onChange={addr.setWhere} />}
            {trimmed.length >= MIN_QUERY_LENGTH && !search.failed && <ScopeChips counts={scopeCounts(search.answer, search.olderHits)} value={addr.scope} onChange={addr.setScope} />}
            {searched && <Filters t={t} homes={homesOf(all)} home={home} setHome={setHome} date={date} setDate={setDate} />}
        </div>
    );

    return (
        <LibraryPage header={<PageHeader title={t('find.page.title', 'Search results')} />} toolbar={toolbar}>
            <div data-testid="search-page">
                {!search.failed && <ChatWindowNote t={t} scope={search.chatScope} loading={search.olderLoading} failed={search.olderFailed} onOlder={search.loadOlder} />}
                {trimmed
                    ? <SearchStatus t={t} failed={search.failed} answer={search.answer} loading={search.loading} empty={searched && rows === 0} query={trimmed} />
                    : <p className="m-0 text-[var(--ui-text-muted)]">{t('find.page.start', 'Type what you are looking for. Bee searches the titles and the words inside your chats, meetings, documents, projects and tasks.')}</p>}
                {!search.failed && views.map((view) => (
                    <ResultGroup key={view.def.key} t={t} view={view} query={trimmed} selectedIdx={-1} setSelectedIdx={() => undefined} open={open} openList={openers.onNavigate} />
                ))}
            </div>
        </LibraryPage>
    );
}
