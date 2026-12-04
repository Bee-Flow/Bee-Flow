// A document for the Documents overview to show on the right as it opens, handed over by another tab of the page
// (the Templates tab's "Make a document": the new document, read-only beside the list, with "Edit"). Taken once.
import { useEffect } from 'react';
import type { LibraryRow } from '../documentQueries';
import { libraryItem, type LibraryItem } from './overviewItems';

let next: LibraryRow | null = null;

/** Show this document on the right the next time the overview opens. */
export function showNextInOverview(row: LibraryRow): void {
    next = row;
}

/** The document handed over, once; null when there is none. */
function takeShowNext(): LibraryRow | null {
    const row = next;
    next = null;
    return row;
}

/** The overview's viewer, which shows the document handed over (if any) as the overview opens. */
export function useShowNext<V extends { openDocument: (item: LibraryItem) => void }>(viewer: V): V {
    const { openDocument } = viewer;
    useEffect(() => {
        const row = takeShowNext();
        if (row) openDocument(libraryItem(row));
    }, [openDocument]);
    return viewer;
}
