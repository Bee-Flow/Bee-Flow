// The library rows the overview shows: one list that grows page by page ("Load more"), narrowed on the server by
// place, folder, archive, family, the name search and the period; the count per type chip; and the documents whose text
// matches the search (the one search behind Ctrl+K, which reads the text of the most recent documents).
import { useEffect } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import scopedStorage from '@/utils/scopedStorage';
import { useSearchQuery, type SearchHit } from '@/api/queries/shellSearch';
import { listDocumentsPage } from '../documentsApi';
import { docKeys, type LibraryRow, type People } from '../documentQueries';
import { listFilterOf, type Family } from './families';
import { periodStart, type Period } from './rowGroups';
import type { OverviewSort, Place } from './useOverviewFilters';

const OVERVIEW_PAGE_SIZE = 30;
/** The shortest search the text search is asked for. */
const TEXT_SEARCH_MIN = 2;

export interface OverviewScope {
    place: Place;
    /** undefined: every folder; '': not in a folder. */
    folderId: string | undefined;
    archived: boolean;
    /** A category the rows carry ('' for any). */
    category: string;
}

interface LibraryPage { documents: LibraryRow[]; total: number; people: People; notebooks: boolean; spreadsheets: boolean; categories?: string[]; searchCut?: boolean }

/** The list request's filters for a scope, a family, a search and a period (what changed since its start). */
function requestOf(scope: OverviewScope, family: Family | null, search: string, sort: OverviewSort, period: Period = 'any') {
    const since = periodStart(period);
    return {
        // Real files in the library too, and a family narrowed on the server (files and Bee Flow kinds alike).
        files: '1' as const,
        ...(scope.archived ? { archived: '1' } : { kind: 'document' as const }),
        ...(scope.place !== 'all' ? { place: scope.place } : {}),
        ...(scope.folderId !== undefined ? { folderId: scope.folderId } : {}),
        ...(scope.category ? { category: scope.category } : {}),
        ...(family ? listFilterOf(family) : {}),
        ...(search ? { query: search } : {}),
        ...(since !== null ? { updatedAfter: new Date(since).toISOString() } : {}),
        sort,
    };
}

const overviewKey = (request: object) => [...docKeys.all, 'overview', request] as const;

/** Whether the reader had notebooks the last time the list answered: the Notebooks chip is there before it answers again. */
const NOTEBOOKS_KEY = 'documents.overview.notebooks';

function useNotebooksFlag(answered: boolean | undefined): boolean {
    useEffect(() => {
        if (answered !== undefined) scopedStorage.setItem(NOTEBOOKS_KEY, answered ? '1' : '0');
    }, [answered]);
    return answered ?? scopedStorage.getItem(NOTEBOOKS_KEY) === '1';
}

export function useOverviewLibrary(scope: OverviewScope, family: Family | null, search: string, sort: OverviewSort, period: Period = 'any') {
    const request = requestOf(scope, family, search, sort, period);
    const query = useInfiniteQuery({
        queryKey: overviewKey(request),
        initialPageParam: 0,
        queryFn: async ({ pageParam }): Promise<LibraryPage> => (await listDocumentsPage({ ...request, limit: OVERVIEW_PAGE_SIZE, offset: pageParam })) as LibraryPage,
        // The rows on screen stay while another search or filter loads, but not into or out of the archive, whose
        // rows have other actions.
        placeholderData: (previous, previousQuery) => {
            const before = previousQuery?.queryKey[2] as { archived?: string } | undefined;
            return before && !!before.archived === scope.archived ? previous : undefined;
        },
        getNextPageParam: (last, pages) => {
            const loaded = pages.reduce((n, p) => n + p.documents.length, 0);
            return loaded < last.total && last.documents.length > 0 ? loaded : undefined;
        },
    });
    const pages = query.data?.pages ?? [];
    const people = Object.assign({}, ...pages.map((p) => p.people)) as People;
    const notebooks = useNotebooksFlag(pages[0] ? pages[0].notebooks === true : undefined);
    return {
        rows: pages.flatMap((p) => p.documents),
        /** How many pages are loaded: one more is an order the person asked for ("Load more"). */
        pages: pages.length,
        /** Every category in use (the server lists them all, not only those on the rows loaded). */
        categories: pages[0]?.categories ?? [],
        total: pages[0]?.total ?? 0,
        people,
        notebooks,
        spreadsheets: pages[0]?.spreadsheets === true,
        /** A name search could not open every sealed file name: "nothing found" is not the whole answer. */
        searchCut: pages[0]?.searchCut === true,
        status: (query.isError && !query.data ? 'error' : query.isPending ? 'loading' : 'ok') as 'error' | 'loading' | 'ok',
        hasMore: query.hasNextPage,
        loadingMore: query.isFetchingNextPage,
        refreshing: query.isPlaceholderData,
        loadMore: () => { void query.fetchNextPage(); },
        retry: () => { void query.refetch(); },
    };
}

interface CountAnswer { total: number; notebooks: boolean; spreadsheets: boolean }

/** One count request: the total of a filter, and what this reader may start (the list answers both). */
function countQuery(scope: OverviewScope, family: Family | null) {
    const request = requestOf(scope, family, '', 'updated');
    return {
        queryKey: [...docKeys.all, 'overview-count', request] as const,
        queryFn: async (): Promise<CountAnswer> => {
            const page = (await listDocumentsPage({ ...request, limit: 1, offset: 0 })) as LibraryPage;
            return { total: page.total, notebooks: page.notebooks === true, spreadsheets: page.spreadsheets === true };
        },
        staleTime: 30_000,
    };
}

/** Whether this reader may start notebooks and sheets (the same request as the "All" count of the whole library). */
export function useLibraryAbilities(): { notebooks: boolean; spreadsheets: boolean } {
    const data = useQuery(countQuery({ place: 'all', folderId: undefined, archived: false, category: '' }, null)).data;
    return { notebooks: data?.notebooks === true, spreadsheets: data?.spreadsheets === true };
}

/** The documents whose text matches the search, besides those whose name does (`named`: already listed). */
export function useTextMatches(search: string, enabled: boolean, named: ReadonlySet<string>): { hits: SearchHit[]; loading: boolean } {
    const on = enabled && search.length >= TEXT_SEARCH_MIN;
    const query = useSearchQuery(search, on);
    if (!on) return { hits: [], loading: false };
    const hits = (query.data?.results?.documents ?? []).filter((h) => !!h.snippet && !named.has(h.id));
    return { hits, loading: query.isFetching };
}
