// The Documents tab: one list of everything a person works with. The toolbar (search, period, sort, list or grid),
// the type chips with their counts, the places column (whose and where, the folders, the archive; one menu in the
// toolbar on a tablet or phone), then the rows: grouped by when they changed, or by where the search found them,
// rows of the same name folded, and "Load more" at the end while the library has more.
import { useMemo, type ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { Button } from '@/ui/Button';
import type { Folder, LibraryRow } from '../documentQueries';
import { FAMILIES } from './families';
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

/** What shows when no row does: the first visit, no search results, an empty archive, or an empty filter. */
function Nothing({ props, total }: { props: DocumentsOverviewProps; total: number | null }) {
    const { t } = useTranslation();
    const { f, where } = props;
    const filtered = !!f.family || f.period !== 'any' || !!f.category;
    if (!filtered && where.place === 'all' && where.folderId === undefined && !where.archived && !f.search && total === 0) return <FirstVisit onUpload={props.onUpload} onTemplate={props.onTemplate} />;
    if (f.search) return <NoResults query={f.search} onClear={() => f.setQuery('')} />;
    if (where.folderId && !filtered) {
        return <NothingHere text={t('documents_library.folders.empty_title', 'This folder is empty')} action={t('documents_overview.archive_leave', 'Back to all documents')} onAction={() => props.places.onPlace('all')} />;
    }
    if (where.archived && !f.family) {
        return <NothingHere text={t('documents.library.archive_empty', 'Nothing archived')} action={t('documents_overview.archive_leave', 'Back to all documents')} onAction={() => props.places.onPlace('all')} />;
    }
    return <NothingHere text={t('documents_overview.empty.filtered', 'Nothing here with these filters.')} action={t('documents_overview.empty.clear', 'Clear the filters')} onAction={() => { f.clear(); props.places.onPlace('all'); }} />;
}

function Body({ props, sections, library, nothing }: { props: DocumentsOverviewProps; sections: ListSection[]; library: ReturnType<typeof useOverviewLibrary>; nothing: ReactNode }) {
    const { f, me, rowActs, rights, onOpen } = props;
    const ctx: RowContext = { me, people: library.people, query: f.search, acts: rowActs, rights, onOpen, selection: props.selection };
    if (library.status === 'loading') return <SkeletonRows />;
    if (library.status === 'error') return <LoadFailed onRetry={library.retry} />;
    if (!sections.length) return <>{nothing}</>;
    return f.layout === 'grid' ? <OverviewGrid sections={sections} ctx={ctx} /> : <OverviewList sections={sections} ctx={ctx} busy={library.refreshing} />;
}

export default function DocumentsOverview(props: DocumentsOverviewProps) {
    const { t } = useTranslation();
    const { f, where, folders } = props;
    const scope = { place: where.place, folderId: where.folderId, archived: where.archived, category: f.category };
    const library = useOverviewLibrary(scope, f.family, f.search, f.sort);
    const counts = useFamilyCounts(scope);
    const items = useMemo(() => library.rows.map(libraryItem).filter((item) => inPeriod(item, f.period)), [library.rows, f.period]);
    const named = useMemo(() => new Set(library.rows.map((r) => r.id)), [library.rows]);
    const text = useTextMatches(f.search, !where.archived, named);
    const textItems = useMemo(() => text.hits.map(textItem).filter((item) => (!f.family || item.family === f.family) && inPeriod(item, f.period)), [text.hits, f.family, f.period]);
    const sections = useSections(items, textItems, f, t);
    const placesProps: PlacesProps = { ...props.places, where, folders, categories: library.categories, category: f.category, onCategory: f.setCategory };
    const count = sections.reduce((n, s) => n + s.items.length, 0);
    const nothing = <Nothing props={props} total={library.status === 'ok' ? library.total : null} />;
    return (
        <div className="flex min-w-0 flex-col gap-3" data-testid="documents-overview">
            <OverviewToolbar f={f} places={placeMenuItems(placesProps, t)} />
            <TypeChips f={f} counts={counts} families={FAMILIES.filter((x) => x !== 'notebook' || library.notebooks)} />
            <div className="grid min-w-0 gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
                <div className="hidden lg:block"><PlacesNav {...placesProps} /></div>
                <div className="flex min-w-0 flex-col gap-2">
                    {f.search && library.status === 'ok' && (
                        <p className={cx('m-0 px-2 text-[var(--ui-text-muted)]', TEXT_SM)} role="status" data-testid="overview-search-heading">{searchHeading(count, f, where, folders, t)}</p>
                    )}
                    {props.top?.(library.rows)}
                    <Body props={props} sections={sections} library={library} nothing={nothing} />
                    {library.hasMore && moreInPeriod(library.rows, f) && (
                        <div className="flex justify-center pt-2">
                            <Button variant="secondary" size="sm" busy={library.loadingMore} onClick={library.loadMore} data-testid="overview-load-more">
                                {t('documents_overview.load_more', 'Load more')}
                            </Button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
