// Where in the library the reader is: the tab, the archive, the folder. It is in the address, so Back and Forward walk
// through it, a reload keeps it and it can be passed on. What narrows the list (search, kind, sort) is not a place.

import { useState } from 'react';
import { navigate, useLocation } from '@/router/history';
import type { LibraryFilters } from '../documentQueries';

interface LibraryPlace {
    kind: LibraryFilters['kind'];
    archived: boolean;
    /** undefined: every folder; '': not in a folder. */
    folderId: string | undefined;
}

const TAB_OF_KIND: Record<LibraryPlace['kind'], string> = { document: '', template: 'templates', section: 'text-blocks' };
const NO_FOLDER = 'none';
const OWN_PARAMS = ['tab', 'archived', 'folder'];

function readPlace(search: string): LibraryPlace {
    const params = new URLSearchParams(search);
    const tab = params.get('tab');
    const folder = params.get('folder');
    return {
        kind: tab === 'templates' ? 'template' : tab === 'text-blocks' ? 'section' : 'document',
        archived: params.get('archived') === '1',
        folderId: folder === NO_FOLDER ? '' : folder || undefined,
    };
}

function queryOf(place: LibraryPlace, rest: URLSearchParams): string {
    const params = new URLSearchParams();
    if (TAB_OF_KIND[place.kind]) params.set('tab', TAB_OF_KIND[place.kind]);
    if (place.archived) params.set('archived', '1');
    if (place.folderId !== undefined) params.set('folder', place.folderId || NO_FOLDER);
    for (const [name, value] of rest) if (!OWN_PARAMS.includes(name)) params.append(name, value);
    const text = params.toString();
    return text && `?${text}`;
}

/** The query part of the library's address for this place; '' for the plain list. */
const placeSearch = (place: LibraryPlace): string => queryOf(place, new URLSearchParams());

/**
 * `onList`: no document is open over the list, so the address is the list's. While one is open the place is kept, and
 * `search` is the query part to come back with. `setPlace` with `replace` corrects the address instead of adding a step.
 */
export function useLibraryPlace(onList: boolean) {
    const location = useLocation();
    const [place, setLocal] = useState(() => readPlace(onList ? location.search : ''));
    const [seen, setSeen] = useState({ search: location.search, onList });
    if (seen.search !== location.search || seen.onList !== onList) {
        setSeen({ search: location.search, onList });
        if (onList) setLocal(readPlace(location.search));
    }
    const setPlace = (patch: Partial<LibraryPlace>, { replace = false }: { replace?: boolean } = {}) => {
        const next = { ...place, ...patch };
        setLocal(next);
        // The address keeps what is not the library's own.
        if (onList) navigate(window.location.pathname + queryOf(next, new URLSearchParams(window.location.search)), { replace, state: window.history.state });
    };
    return { place, setPlace, search: placeSearch(place) };
}
