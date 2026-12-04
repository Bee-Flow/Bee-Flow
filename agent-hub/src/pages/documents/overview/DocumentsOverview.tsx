// The Documents tab: one list of everything a person works with. The toolbar (search, period, list or grid; the sort
// in the grid, the column headings in the list), the type chips, the places column (whose and where, the folders, the archive; one menu in the
// toolbar on a tablet or phone), then the rows: grouped by when they changed, or by where the search found them,
// rows of the same name folded, and "Load more" at the end while the library has more.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { Button } from '@/ui/Button';
import type { Folder, LibraryRow, People } from '../documentQueries';
import { FAMILIES } from './families';
import FileViewer, { type FileViewerProps } from './FileViewer';
import { sharedByReader } from './SharedWith';
import { useFileViewer, type FileViewer as Viewer, type Viewed } from './useFileViewer';
import { useLibraryFileActs } from './useLibraryFileActs';
import { askBeeAboutChatPicture, askBeeAboutLibraryFile } from './askBee';
import { libraryFileErrorText } from '@/components/files/libraryFileError';
import toast from '@/components/shared/Toast';
import { ChatFilesBanner, OlderChats } from './ChatFilesStatus';
import { editChatFile, useChatOverview, useKeptActs, type ChatOverview } from './useChatOverview';
import { storedKeyOf } from './chatItems';
import { useViewport } from '@/hooks/useViewport';
import { libraryItem, textItem, type LibraryItem, type OverviewItem } from './overviewItems';
import OverviewGrid from './OverviewGrid';
import Crumbs from './Crumbs';
import OverviewList, { sectionsOf, type ListSection } from './OverviewList';
import { openLibraryItem, type RowContext } from './OverviewRow';
import { FirstVisit, LoadFailed, NoResults, NothingHere, SkeletonRows } from './OverviewStates';
import { OverviewToolbar, TypeChips } from './OverviewToolbar';
import { periodLabel, placeLabel, useNotedOrigin, useWhereLabel } from './overviewWords';
import PlacesNav, { placeMenuItems, type PlacesProps, type Where } from './PlacesNav';
import { amongNewest, inPeriod, newestFirst } from './rowGroups';
import { useOverviewLibrary, useTextMatches } from './useOverviewData';
import { useLocations, type Locations } from './useLocations';
import { useSteadyOrder } from './useSteadyOrder';
import { usePanelKeys } from './usePanelKeys';
import { useViewerAddress } from './useViewerAddress';
import { useShowNext } from './showNext';
import type { OverviewFilters } from './useOverviewFilters';

export interface DocumentsOverviewProps {
    f: OverviewFilters;
    /** Counts what the person added themselves: each time the list takes its own order, even under the pointer. */
    changed?: number;
    where: Where;
    folders: Folder[];
    me: string | null;
    rowActs: RowContext['acts'];
    rights: RowContext['rights'];
    places: Omit<PlacesProps, 'where' | 'folders' | 'counts' | 'categories' | 'category' | 'onCategory' | 'onDropDocument'> & {
        /** Move a library row into a folder ('' for none): a row dragged onto a folder of the places column. */
        moveTo?: (row: LibraryRow, folderId: string) => void;
    };
    onOpen: (item: OverviewItem) => void;
    /** Open a document by its id (the text made from a file). */
    onOpenDocument: (id: string) => void;
    onUpload: () => void;
    onTemplate: () => void;
    selection?: RowContext['selection'];
    /** Above the rows, given the library rows loaded (the bar that files the ticked ones). */
    top?: (rows: LibraryRow[]) => ReactNode;
}

type Translate = ReturnType<typeof useTranslation>['t'];

/** "4 results for ‘q’"; the place and the period only when they narrow it ("… in customers, this week"). */
export function searchHeading(count: number, f: OverviewFilters, where: Where, folders: Folder[], t: Translate): string {
    const narrowed = where.archived || where.folderId !== undefined || where.place !== 'all' || f.period !== 'any';
    if (!narrowed) {
        return count === 1
            ? t('documents_overview.search.heading_short_one', '1 result for ‘{query}’', { query: f.search })
            : t('documents_overview.search.heading_short', '{count} results for ‘{query}’', { count, query: f.search });
    }
    const place = where.archived ? t('documents_overview.archive', 'Archive')
        : where.folderId ? folders.find((x) => x.id === where.folderId)?.name ?? ''
            : placeLabel(where.place, t);
    const vars = { count, query: f.search, place: place.toLowerCase(), period: periodLabel(f.period, t).toLowerCase() };
    return count === 1
        ? t('documents_overview.search.heading_one', '1 result for ‘{query}’ in {place}, {period}', vars)
        : t('documents_overview.search.heading', '{count} results for ‘{query}’ in {place}, {period}', vars);
}

/** The search's heading over what it found; nothing found says so once, in the empty state (null). */
function resultsHeading(sections: ListSection[], f: OverviewFilters, where: Where, folders: Folder[], t: Translate): string | null {
    const found = sections.reduce((n, x) => n + x.items.length, 0);
    return found > 0 ? searchHeading(found, f, where, folders, t) : null;
}

/** The sections on screen: by search group while searching, else by when they changed (or one list, sorted by name or by when made). */
function useSections(items: OverviewItem[], textItems: OverviewItem[], f: OverviewFilters, t: Translate): ListSection[] {
    return useMemo(() => {
        if (!f.search) return sectionsOf(items, f.sort === 'updated' || f.sort === 'oldest', t);
        const named = sectionsOf(items, false, t).map((s) => ({ ...s, id: 'name', title: t('documents_overview.search.in_name', 'In the name') }));
        const inText = sectionsOf(textItems, false, t).map((s) => ({ ...s, id: 'text', title: t('documents_overview.search.in_text', 'In the text') }));
        return [...named, ...inText];
    }, [items, textItems, f.search, f.sort, t]);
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
function Nothing({ props, searchCut }: { props: DocumentsOverviewProps; searchCut: boolean }) {
    const { t } = useTranslation();
    const { f, where } = props;
    const filtered = !!f.family || f.period !== 'any' || !!f.category;
    if (f.search) return <NoResults query={f.search} cut={searchCut} onClear={() => f.setQuery('')} />;
    if (where.folderId && !filtered) {
        return <NothingHere text={t('documents_library.folders.empty_title', 'This folder is empty')} action={t('documents_overview.archive_leave', 'Back to all documents')} onAction={() => props.places.onPlace('all')} />;
    }
    if (where.archived && !f.family) {
        return <NothingHere text={t('documents.library.archive_empty', 'Nothing archived')} action={t('documents_overview.archive_leave', 'Back to all documents')} onAction={() => props.places.onPlace('all')} />;
    }
    return <NothingHere text={t('documents_overview.empty.filtered', 'Nothing here with these filters.')} action={t('documents_overview.empty.clear', 'Clear the filters')} onAction={() => { f.clear(); props.places.onPlace('all'); }} />;
}

interface BodyProps { props: DocumentsOverviewProps; sections: ListSection[]; library: ReturnType<typeof useOverviewLibrary>; nothing: ReactNode; chat: ChatOverview; files: RowContext['files']; viewer: Viewer; textCopies: ReadonlyMap<string, LibraryRow>; wide: boolean }

/** Where a row lives, in the Where column: the folder it is filed in by name, else private, shared or in a project. */
function useWhereOf(me: string | null, folders: readonly Folder[]) {
    const where = useWhereLabel(me);
    return (item: LibraryItem): string => {
        const { folderId, projectId } = item.row;
        const folder = folderId && !projectId ? folders.find((x) => x.id === folderId) : undefined;
        return folder ? folder.name : where(item.row);
    };
}

/** How a row opens on the right, for opening one by its id. */
export type Opener = Pick<RowContext, 'files' | 'preview' | 'onOpen'> & { chat?: Pick<NonNullable<RowContext['chat']>, 'onOpenFile'> };

/** Open on the right the row of the list on screen with this id (a link, Back or Forward); false when it is not there. */
export function openOnScreen(id: string, sections: readonly ListSection[], ctx: Opener): boolean {
    const item = sections.flatMap((s) => s.items.flatMap((f) => [f.row, ...f.same])).find((i) => i.id === id);
    if (!item || item.source === 'text') return false;
    if (item.source === 'library') {
        if (item.row.docType === 'notebook') return false;
        openLibraryItem(item, ctx);
    } else ctx.chat?.onOpenFile(item, null);
    return true;
}

function Body({ props, sections, library, nothing, chat, files, viewer, textCopies, wide }: BodyProps) {
    const { f, me, rowActs, rights, onOpen } = props;
    const whereOf = useWhereOf(me, props.folders);
    const ctx: RowContext = {
        me, people: library.people, query: f.search, acts: rowActs, rights, onOpen, selection: props.selection, files, textCopies, whereOf,
        chat: { ...chat.acts, onOpenRow: (row) => (row.docType === 'notebook' ? onOpen(libraryItem(row)) : viewer.openDocument(libraryItem(row))), boxRoom: !!props.selection && !rights.archived },
        preview: viewer.openDocument,
        ...compactBeside(viewer, wide),
    };
    if (library.status === 'loading') return <SkeletonRows />;
    if (library.status === 'error') return <LoadFailed onRetry={library.retry} />;
    if (!sections.length) return chat.chats.loading ? null : <>{nothing}</>;
    // With a file open beside it, the list is a narrow column of names (always rows).
    // While searching the rows are in the groups the search found them in: the headings do not order them.
    const sort = f.search ? undefined : { value: f.sort, set: f.setSort };
    return f.layout !== 'list' && !viewer.viewed ? <OverviewGrid sections={sections} ctx={ctx} small={f.layout === 'tiles'} /> : <OverviewList sections={sections} ctx={ctx} busy={library.refreshing} sort={sort} />;
}

/** When a library row was made, for placing the chat files among them; null when the row does not say. */
const madeAt = (item: OverviewItem): number | null => (item.source === 'library' && item.row.createdAt ? Date.parse(item.row.createdAt) || null : null);

/** The library rows and the chat files in one order: by when they changed (either way round), by name, or when made (the library's own order, chat files among it by their last change). */
function merged(library: OverviewItem[], chats: OverviewItem[], sort: OverviewFilters['sort']): OverviewItem[] {
    if (!chats.length) return library;
    if (sort === 'created') return amongNewest(library, chats, madeAt);
    const all = [...library, ...chats];
    if (sort === 'name') return all.sort((a, b) => a.name.localeCompare(b.name));
    return sort === 'oldest' ? newestFirst(all).reverse() : newestFirst(all);
}

/** The texts made from library files (`copyOf: file:<id>`), by the file's id: they sit inside the file's row. */
function textCopiesOf(rows: readonly LibraryRow[]): Map<string, LibraryRow> {
    const files = new Set(rows.filter((r) => r.docType === 'file').map((r) => r.id));
    const out = new Map<string, LibraryRow>();
    for (const r of rows) {
        const of = r.copyOf?.startsWith('file:') ? r.copyOf.slice(5) : null;
        if (of && files.has(of)) out.set(of, r);
    }
    return out;
}

const isTextCopy = (row: LibraryRow, copies: ReadonlyMap<string, LibraryRow>): boolean => !!row.copyOf?.startsWith('file:') && copies.get(row.copyOf.slice(5))?.id === row.id;

/** Where a library file came from (when that is not the reader) and lives, for the panel's line ("From chat ‘…’ · Private"). */
export function useLibraryLine(me: string | null, people: People) {
    const where = useWhereLabel(me);
    const origin = useNotedOrigin(me, people);
    return (item: LibraryItem) => [origin(item.row), where(item.row)].filter(Boolean).join(' · ');
}

/** Share from the panel's line: for a document the reader shares. */
function shareOfReader(me: string | null, share: ((row: LibraryRow) => void) | undefined): FileViewerProps['shareOf'] {
    return share ? (item) => (sharedByReader(item.row, me) ? () => share(item.row) : null) : undefined;
}

/** "Edit" from the panel: a file (from a chat too) in a new chat the server makes with the file beside it; a picture from a chat in a new chat, attached, with Image on there. */
function askFromViewer(viewed: Viewed, version: number | null, fail: (e: unknown) => void): void {
    if (viewed.kind === 'document') return;
    if (viewed.kind === 'chat') editChatFile(viewed.item).catch(fail);
    else if (viewed.kind === 'picture') askBeeAboutChatPicture(viewed.item.conversation, viewed.item.name, storedKeyOf(viewed.item, version)).catch(fail);
    else askBeeAboutLibraryFile(viewed.item.row.id, viewed.item.name, viewed.item.row.file?.version ?? null).catch(fail);
}

/** Beside an open file (on a wide screen) the rows are the narrow column's, the open one the current one. */
export function compactBeside(viewer: Viewer, wide: boolean): Pick<RowContext, 'compact' | 'currentId'> {
    const viewed = viewer.viewed;
    return viewed && wide ? { compact: true, currentId: viewed.item.id } : {};
}

/** The main column of the list: where it is (breadcrumbs), the search heading, the chat files' banner, the filing bar, then the rows. */
function ListColumn({ props, library, chat, heading, bare, children }: { props: DocumentsOverviewProps; library: ReturnType<typeof useOverviewLibrary>; chat: ChatOverview; heading: string | null; bare: boolean; children: ReactNode }) {
    return (
        <div className="flex min-w-0 flex-col gap-2">
            {!bare && <Crumbs where={props.where} folders={props.folders} onAll={() => props.places.onPlace('all')} onFolder={(id) => props.places.onFolder(id)} />}
            {heading !== null && <p className={cx('m-0 px-2 text-[var(--ui-text-muted)]', TEXT_SM)} role="status" data-testid="overview-search-heading">{heading}</p>}
            <ChatFilesBanner chat={chat} />
            {props.top?.(library.rows)}
            {children}
        </div>
    );
}

/** The end of the list: "Load more" while the library has more (of the chosen period: the server narrows to it), then the older chats. */
function ListEnd({ library, chat }: { library: ReturnType<typeof useOverviewLibrary>; chat: ChatOverview }) {
    const { t } = useTranslation();
    return (
        <>
            {library.hasMore && (
                <div className="flex justify-center pt-2">
                    <Button variant="secondary" size="sm" busy={library.loadingMore} onClick={library.loadMore} data-testid="overview-load-more">
                        {t('documents_overview.load_more', 'Load more')}
                    </Button>
                </div>
            )}
            <OlderChats chat={chat} />
        </>
    );
}

/**
 * What the page shows around the main area: a file open beside the list (on a wide screen) hides the toolbar, the
 * chips and the places column; an open connected folder hides the toolbar and the chips and keeps the places column,
 * until one of its files opens beside it.
 */
function layoutOf(fileOpen: boolean, live: boolean, liveFile = false): { bare: boolean; column: boolean } {
    return { bare: fileOpen || live, column: (live && !liveFile) || (!live && !fileOpen) };
}

/** The places column's props: choosing a place, a folder, a category or the archive leaves an open connected folder; a row dropped on a folder moves there. */
function placesPropsOf(props: DocumentsOverviewProps, locations: Locations, categories: string[], rows: readonly LibraryRow[]): PlacesProps {
    const { places, f } = props;
    const { moveTo } = places;
    const onDropDocument = moveTo ? (id: string, folderId: string) => { const row = rows.find((r) => r.id === id); if (row) moveTo(row, folderId); } : undefined;
    const leave = <A extends unknown[]>(go: (...args: A) => void) => (...args: A) => { locations.close(); go(...args); };
    return {
        ...places, where: props.where, folders: props.folders, categories, category: f.category,
        onPlace: leave(places.onPlace), onFolder: leave(places.onFolder), onArchive: leave(places.onArchive), onCategory: leave(f.setCategory),
        locations: locations.slot, locationItems: locations.menuItems, onDropDocument,
    };
}

/**
 * The list with a file open beside it: on a wide screen a column of names and the panel; else the panel over all.
 * Escape closes the panel and the focus goes back to its row; over the whole screen Tab stays inside it (usePanelKeys).
 */
export function WithViewer({ viewer, wide, libraryLine, shareOf, onEdit, openById, children }: {
    viewer: Viewer; wide: boolean; libraryLine: (item: LibraryItem) => string; onEdit: (item: LibraryItem) => void;
    /** Share from the panel's line, for a document the reader shares. */
    shareOf?: FileViewerProps['shareOf'];
    /** Open a row of the list by its id (the file named in the address: a link, Back, Forward); false when it is not there. */
    openById: (id: string) => boolean;
    children: ReactNode;
}) {
    const { t } = useTranslation();
    const frame = useRef<HTMLDivElement>(null);
    usePanelKeys(viewer, !wide, frame);
    // Here, not in the list: the list is drawn anew when a file opens beside it, this stays.
    useViewerAddress(viewer, openById);
    const viewed = viewer.viewed;
    if (!viewed) return <>{children}</>;
    const panel = <FileViewer viewer={viewer} viewed={viewed} libraryLine={libraryLine} shareOf={shareOf} fullScreen={!wide} onEdit={onEdit}
        onAskBee={(v, version) => askFromViewer(v, version, (e) => toast.error(libraryFileErrorText(t, e)))} />;
    if (!wide) return <>{children}<div ref={frame} data-testid="file-viewer-frame">{panel}</div></>;
    return (
        <div className="grid min-w-0 grid-cols-[360px_minmax(0,1fr)] gap-0 border-t border-[var(--ui-border)]" data-testid="overview-with-viewer">
            <div className="min-w-0 overflow-y-auto border-r border-[var(--ui-border)] pr-3 pt-2 lg:max-h-[calc(100dvh-140px)]">{children}</div>
            <div ref={frame} className="sticky top-0 h-[calc(100dvh-140px)] min-w-0" data-testid="file-viewer-frame">{panel}</div>
        </div>
    );
}

export default function DocumentsOverview(props: DocumentsOverviewProps) {
    const { t } = useTranslation();
    const { f, where, folders } = props;
    // Both the column and the panel need room: side by side from the desktop width, else the panel over all.
    const wide = useViewport().isDesktop;
    const scope = { place: where.place, folderId: where.folderId, archived: where.archived, category: f.category };
    const library = useOverviewLibrary(scope, f.family, f.search, f.sort, f.period);
    // A document another tab handed over (one just made from a template) shows on the right at once.
    const viewer = useShowNext(useFileViewer());
    const chat = useChatOverview(where, f, library.rows, viewer, useKeptActs(props.rowActs));
    const files = useLibraryFileActs(viewer, props.onOpenDocument);
    const textCopies = useMemo(() => textCopiesOf(library.rows), [library.rows]);
    const [held, setHeld] = useState(false);
    // The server narrows to the period; the filter here also keeps it while the rows of the last list stand in for the new one.
    // "Load more" is an order the person asked for: the next page comes after the rows on screen, even under the pointer.
    const items = useSteadyOrder(useMemo(() => merged(library.rows.filter((r) => !chat.folded.has(r.id) && !isTextCopy(r, textCopies)).map(libraryItem).filter((item) => inPeriod(item, f.period)), chat.items, f.sort),
        [library.rows, chat.folded, textCopies, chat.items, f.period, f.sort]), held, JSON.stringify([scope, f.family, f.search, f.sort, f.period, library.refreshing, library.pages, props.changed ?? 0]));
    const libraryLine = useLibraryLine(props.me, library.people);
    const named = useMemo(() => new Set(library.rows.map((r) => r.id)), [library.rows]);
    const text = useTextMatches(f.search, !where.archived, named);
    const textItems = useMemo(() => text.hits.map(textItem).filter((item) => (!f.family || item.family === f.family) && inPeriod(item, f.period)), [text.hits, f.family, f.period]);
    const sections = useSections(items, textItems, f, t);
    const locations = useLocations();
    const placesProps = placesPropsOf(props, locations, library.categories, library.rows);
    const list = <Body props={props} sections={sections} library={library} nothing={<Nothing props={props} searchCut={library.searchCut} />} chat={chat} files={files} viewer={viewer} textCopies={textCopies} wide={wide} />;
    const { bare, column } = layoutOf(!!viewer.viewed && wide, !!locations.view, locations.fileBeside);
    const heading = f.search && library.status === 'ok' && !bare ? resultsHeading(sections, f, where, folders, t) : null;
    // A first visit is the welcome alone: no filters over a list that has nothing in it yet.
    if (welcome(props, library, chat)) {
        return <div data-testid="documents-overview"><FirstVisit onUpload={props.onUpload} onTemplate={props.onTemplate} /></div>;
    }
    return (
        <div className="flex min-w-0 flex-col gap-3" data-testid="documents-overview">
            {!bare && <OverviewToolbar f={f} places={placeMenuItems(placesProps, t)} headingsSort />}
            {!bare && <TypeChips f={f} families={FAMILIES.filter((x) => x !== 'notebook' || library.notebooks)} />}
            <div className={cx('grid min-w-0 gap-6', column && 'lg:grid-cols-[200px_minmax(0,1fr)]')}>
                {/* The places stay in sight while the list or the grid scrolls. */}
                {column && <div className="hidden lg:sticky lg:top-2 lg:block lg:max-h-[calc(100dvh-1rem)] lg:self-start lg:overflow-y-auto lg:p-1 lg:-m-1"><PlacesNav {...placesProps} /></div>}
                {locations.view ? <div className="min-w-0">{locations.view}</div> : (
                    <ListColumn props={props} library={library} chat={chat} heading={heading} bare={bare}>
                        {/* While the pointer is over the rows, an answer that reorders them waits (useSteadyOrder). */}
                        <div className="min-w-0" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
                            <WithViewer viewer={viewer} wide={wide} libraryLine={libraryLine} shareOf={shareOfReader(props.me, props.rowActs.share)} onEdit={props.onOpen}
                                openById={(id) => openOnScreen(id, sections, { files, preview: viewer.openDocument, onOpen: props.onOpen, chat: chat.acts })}>{list}<ListEnd library={library} chat={chat} /></WithViewer>
                        </div>
                    </ListColumn>
                )}
            </div>
        </div>
    );
}
