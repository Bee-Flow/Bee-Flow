// The Documents tab: one list of everything a person works with. The toolbar (search, period, sort, list or grid),
// the type chips with their counts, the places column (whose and where, the folders, the archive; one menu in the
// toolbar on a tablet or phone), then the rows: grouped by when they changed, or by where the search found them,
// rows of the same name folded, and "Load more" at the end while the library has more.
import { useMemo, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { Button } from '@/ui/Button';
import type { Folder, LibraryRow } from '../documentQueries';
import { FAMILIES, type Family } from './families';
import ChatFileViewer from './ChatFileViewer';
import { ChatFilesBanner, OlderChats } from './ChatFilesStatus';
import { useChatOverview, type ChatOverview } from './useChatOverview';
import PictureViewer from '@/components/chat/sources/PictureViewer';
import { useViewport } from '@/hooks/useViewport';
import { libraryItem, textItem, type OverviewItem } from './overviewItems';
import OverviewGrid from './OverviewGrid';
import OverviewList, { sectionsOf, type ListSection } from './OverviewList';
import type { RowContext } from './OverviewRow';
import { FirstVisit, LoadFailed, NoResults, NothingHere, SkeletonRows } from './OverviewStates';
import { OverviewToolbar, TypeChips } from './OverviewToolbar';
import { periodLabel, placeLabel } from './overviewWords';
import PlacesNav, { placeMenuItems, type PlacesProps, type Where } from './PlacesNav';
import { inPeriod, periodStart } from './rowGroups';
import { useFamilyCounts, useOverviewLibrary, useTextMatches } from './useOverviewData';
import type { OverviewFilters } from './useOverviewFilters';

export interface DocumentsOverviewProps {
    f: OverviewFilters;
    where: Where;
    folders: Folder[];
    me: string | null;
    rowActs: RowContext['acts'];
    rights: RowContext['rights'];
    places: Omit<PlacesProps, 'where' | 'folders' | 'counts' | 'categories' | 'category' | 'onCategory'>;
    onOpen: (item: OverviewItem) => void;
    onUpload: () => void;
    onTemplate: () => void;
    selection?: RowContext['selection'];
    /** Above the rows, given the library rows loaded (the bar that files the ticked ones). */
    top?: (rows: LibraryRow[]) => ReactNode;
}

type Translate = ReturnType<typeof useTranslation>['t'];

/** "4 results for ‘q’ in All, any time". */
function searchHeading(count: number, f: OverviewFilters, where: Where, folders: Folder[], t: Translate): string {
    const place = where.archived ? t('documents_overview.archive', 'Archive')
        : where.folderId ? folders.find((x) => x.id === where.folderId)?.name ?? ''
            : placeLabel(where.place, t);
    return t('documents_overview.search.heading', '{count} results for ‘{query}’ in {place}, {period}', { count, query: f.search, place: place.toLowerCase(), period: periodLabel(f.period, t).toLowerCase() });
}

/** The sections on screen: by search group while searching, else by time (or one list, sorted by name). */
function useSections(items: OverviewItem[], textItems: OverviewItem[], f: OverviewFilters, t: Translate): ListSection[] {
    return useMemo(() => {
        if (!f.search) return sectionsOf(items, f.sort !== 'name', t);
        const named = sectionsOf(items, false, t).map((s) => ({ ...s, id: 'name', title: t('documents_overview.search.in_name', 'In the name') }));
        const inText = sectionsOf(textItems, false, t).map((s) => ({ ...s, id: 'text', title: t('documents_overview.search.in_text', 'In the text') }));
        return [...named, ...inText];
    }, [items, textItems, f.search, f.sort, t]);
}

/** Whether "Load more" can still bring rows of the chosen period (newest first, a row before it ends the period). */
function moreInPeriod(rows: LibraryRow[], f: OverviewFilters): boolean {
    const start = periodStart(f.period);
    if (start === null || f.sort !== 'updated') return true;
    const last = rows[rows.length - 1];
    return !last?.updatedAt || Date.parse(last.updatedAt) >= start;
}

/** Nothing at all yet: no filter, place, folder, archive or search, and an empty library. */
function isFirstVisit({ f, where }: DocumentsOverviewProps, total: number | null): boolean {
    const filtered = !!f.family || f.period !== 'any' || !!f.category || !!f.search;
    return !filtered && where.place === 'all' && where.folderId === undefined && !where.archived && total === 0;
}

/** The welcome instead of the page: a first visit, once both the library and the chat files have answered. */
const welcome = (props: DocumentsOverviewProps, library: ReturnType<typeof useOverviewLibrary>, chat: ChatOverview): boolean => (
    !chat.chats.loading && isFirstVisit(props, library.status === 'ok' ? library.total + chat.items.length : null)
);

/** What shows when no row does: no search results, an empty folder or archive, or an empty filter. */
function Nothing({ props }: { props: DocumentsOverviewProps }) {
    const { t } = useTranslation();
    const { f, where } = props;
    const filtered = !!f.family || f.period !== 'any' || !!f.category;
    if (f.search) return <NoResults query={f.search} onClear={() => f.setQuery('')} />;
    if (where.folderId && !filtered) {
        return <NothingHere text={t('documents_library.folders.empty_title', 'This folder is empty')} action={t('documents_overview.archive_leave', 'Back to all documents')} onAction={() => props.places.onPlace('all')} />;
    }
    if (where.archived && !f.family) {
        return <NothingHere text={t('documents.library.archive_empty', 'Nothing archived')} action={t('documents_overview.archive_leave', 'Back to all documents')} onAction={() => props.places.onPlace('all')} />;
    }
    return <NothingHere text={t('documents_overview.empty.filtered', 'Nothing here with these filters.')} action={t('documents_overview.empty.clear', 'Clear the filters')} onAction={() => { f.clear(); props.places.onPlace('all'); }} />;
}

function Body({ props, sections, library, nothing, chat }: { props: DocumentsOverviewProps; sections: ListSection[]; library: ReturnType<typeof useOverviewLibrary>; nothing: ReactNode; chat: ChatOverview }) {
    const { f, me, rowActs, rights, onOpen } = props;
    const ctx: RowContext = {
        me, people: library.people, query: f.search, acts: rowActs, rights, onOpen, selection: props.selection,
        chat: { ...chat.acts, onOpenRow: (row) => onOpen(libraryItem(row)), boxRoom: !!props.selection && !rights.archived },
    };
    if (library.status === 'loading') return <SkeletonRows />;
    if (library.status === 'error') return <LoadFailed onRetry={library.retry} />;
    if (!sections.length) return chat.chats.loading ? null : <>{nothing}</>;
    // With a file open beside it, the list is a narrow column of names (always rows).
    return f.layout === 'grid' && !chat.viewing ? <OverviewGrid sections={sections} ctx={ctx} /> : <OverviewList sections={sections} ctx={ctx} busy={library.refreshing} />;
}

/** The library rows and the chat files in one order: by when they changed, by name, or (chat files by their last change) when made. */
function merged(library: OverviewItem[], chats: OverviewItem[], sort: OverviewFilters['sort']): OverviewItem[] {
    if (!chats.length) return library;
    const all = [...library, ...chats];
    if (sort === 'name') return all.sort((a, b) => a.name.localeCompare(b.name));
    const time = (i: OverviewItem) => (i.updatedAt ? Date.parse(i.updatedAt) || 0 : 0);
    return all.sort((a, b) => time(b) - time(a));
}

/** The library's counts per type chip, with the chat files added. */
function addCounts(a: Partial<Record<Family | 'all', number>>, b: Partial<Record<Family | 'all', number>>) {
    const out = { ...a };
    for (const [k, n] of Object.entries(b) as Array<[Family | 'all', number]>) out[k] = (out[k] ?? 0) + n;
    return out;
}

/** The list with a chat file open beside it: on a laptop a column of names and the panel; else the panel over all. */
function WithViewer({ chat, wide, children }: { chat: ChatOverview; wide: boolean; children: ReactNode }) {
    const viewing = chat.viewing;
    if (!viewing) return <>{children}</>;
    const viewer = <ChatFileViewer item={viewing} state={chat.side} onAskBee={chat.acts.onAskBee} fullScreen={!wide} />;
    if (!wide) return <>{children}{viewer}</>;
    return (
        <div className="grid min-w-0 grid-cols-[360px_minmax(0,1fr)] gap-0 border-t border-[var(--ui-border)]" data-testid="overview-with-viewer">
            <div className="min-w-0 overflow-y-auto border-r border-[var(--ui-border)] pr-3 pt-2 lg:max-h-[calc(100dvh-140px)]">{children}</div>
            <div className="sticky top-0 h-[calc(100dvh-140px)] min-w-0">{viewer}</div>
        </div>
    );
}

export default function DocumentsOverview(props: DocumentsOverviewProps) {
    const { t } = useTranslation();
    const { f, where, folders } = props;
    const wide = useViewport().width >= 1024;
    const scope = { place: where.place, folderId: where.folderId, archived: where.archived, category: f.category };
    const library = useOverviewLibrary(scope, f.family, f.search, f.sort);
    const chat = useChatOverview(where, f, library.rows);
    const counts = addCounts(useFamilyCounts(scope), chat.counts);
    const items = useMemo(() => merged(library.rows.filter((r) => !chat.folded.has(r.id)).map(libraryItem).filter((item) => inPeriod(item, f.period)), chat.items, f.sort),
        [library.rows, chat.folded, chat.items, f.period, f.sort]);
    const named = useMemo(() => new Set(library.rows.map((r) => r.id)), [library.rows]);
    const text = useTextMatches(f.search, !where.archived, named);
    const textItems = useMemo(() => text.hits.map(textItem).filter((item) => (!f.family || item.family === f.family) && inPeriod(item, f.period)), [text.hits, f.family, f.period]);
    const sections = useSections(items, textItems, f, t);
    const placesProps: PlacesProps = { ...props.places, where, folders, categories: library.categories, category: f.category, onCategory: f.setCategory };
    const count = sections.reduce((n, s) => n + s.items.length, 0);
    const nothing = <Nothing props={props} />;
    const list = <Body props={props} sections={sections} library={library} nothing={nothing} chat={chat} />;
    const open = !!chat.viewing && wide;
    // A first visit is the welcome alone: no filters over a list that has nothing in it yet.
    if (welcome(props, library, chat)) {
        return <div data-testid="documents-overview"><FirstVisit onUpload={props.onUpload} onTemplate={props.onTemplate} /></div>;
    }
    return (
        <div className="flex min-w-0 flex-col gap-3" data-testid="documents-overview">
            {!open && <OverviewToolbar f={f} places={placeMenuItems(placesProps, t)} />}
            {!open && <TypeChips f={f} counts={counts} families={FAMILIES.filter((x) => x !== 'notebook' || library.notebooks)} />}
            <div className={cx('grid min-w-0 gap-6', !open && 'lg:grid-cols-[200px_minmax(0,1fr)]')}>
                {!open && <div className="hidden lg:block"><PlacesNav {...placesProps} /></div>}
                <div className="flex min-w-0 flex-col gap-2">
                    {f.search && library.status === 'ok' && !open && (
                        <p className={cx('m-0 px-2 text-[var(--ui-text-muted)]', TEXT_SM)} role="status" data-testid="overview-search-heading">{searchHeading(count, f, where, folders, t)}</p>
                    )}
                    <ChatFilesBanner chat={chat} />
                    {props.top?.(library.rows)}
                    <WithViewer chat={chat} wide={wide}>{list}</WithViewer>
                    {library.hasMore && moreInPeriod(library.rows, f) && (
                        <div className="flex justify-center pt-2">
                            <Button variant="secondary" size="sm" busy={library.loadingMore} onClick={library.loadMore} data-testid="overview-load-more">
                                {t('documents_overview.load_more', 'Load more')}
                            </Button>
                        </div>
                    )}
                    <OlderChats chat={chat} />
                </div>
            </div>
            {chat.picture && <PictureViewer images={[chat.picture.picture]} at={0} onAt={(at) => { if (at === null) chat.setPicture(null); }} />}
        </div>
    );
}
