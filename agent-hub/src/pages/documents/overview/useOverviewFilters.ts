// What the Documents overview is narrowed to: the place (all, mine, shared with me, in projects, a folder, the
// archive), one family of the type chips, the period, the sort, the search, list or grid. The folder and the
// archive stay in the address (libraryPlace.ts), so deep links and Back keep working; the rest is this screen's.
import { useEffect, useState } from 'react';
import scopedStorage from '@/utils/scopedStorage';
import type { Family } from './families';
import type { Period } from './rowGroups';

export type Place = 'all' | 'mine' | 'shared' | 'projects';
/** Newest change first, oldest change first (the Changed heading clicked again), by name, newest made first. */
export type OverviewSort = 'updated' | 'oldest' | 'name' | 'created';
export type OverviewLayout = 'list' | 'grid';

const SEARCH_DEBOUNCE_MS = 250;
const LAYOUT_KEY = 'documents.overviewLayout';

/** List or grid: the person's own choice, kept on this device (the list until they choose); a project's Library follows it. */
export function useOverviewLayout(): [OverviewLayout, (next: OverviewLayout) => void] {
    const [layout, setLayout] = useState<OverviewLayout>(() => (scopedStorage.getItem(LAYOUT_KEY) === 'grid' ? 'grid' : 'list'));
    const choose = (next: OverviewLayout) => { setLayout(next); scopedStorage.setItem(LAYOUT_KEY, next); };
    return [layout, choose];
}

export function useOverviewFilters() {
    const [place, setPlace] = useState<Place>('all');
    const [family, setFamily] = useState<Family | null>(null);
    const [period, setPeriod] = useState<Period>('any');
    const [sort, setSort] = useState<OverviewSort>('updated');
    const [query, setQuery] = useState('');
    const [category, setCategory] = useState('');
    const [debounced, setDebounced] = useState('');
    const [layout, setLayout] = useOverviewLayout();
    useEffect(() => {
        const timer = setTimeout(() => setDebounced(query.trim()), SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [query]);
    const clear = () => { setFamily(null); setPeriod('any'); setPlace('all'); setCategory(''); };
    return { place, setPlace, family, setFamily, period, setPeriod, sort, setSort, query, setQuery, search: debounced, layout, setLayout, category, setCategory, clear };
}

export type OverviewFilters = ReturnType<typeof useOverviewFilters>;
