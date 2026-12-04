// The document open beside the chat has its id in the address (?doc=<id>), so a reload or a pasted link opens the
// editor again. The chat's own address writer (hubUrl) rewrites the path without the query, so the id is put back
// after every render that left it out. Only the query string changes: a rewrite of the same entry, not a new page.
import { useEffect, useRef } from 'react';

const PARAM = 'doc';

/** The document id an address names, or null. */
export function documentIdInAddress(search: string): string | null {
    return new URLSearchParams(search).get(PARAM) || null;
}

/** An address with the document id set (or taken off when `id` is null). */
export function withDocumentId(search: string, id: string | null): string {
    const params = new URLSearchParams(search);
    if (id) params.set(PARAM, id);
    else params.delete(PARAM);
    const text = params.toString();
    return text ? `?${text}` : '';
}

export default function useDocumentInAddress(id: string | null, open: (id: string) => void): void {
    // An id in the address on arrival opens its document; until it is open (or a moment has passed) the address is kept as it is.
    const restoring = useRef<string | null>(documentIdInAddress(window.location.search));
    useEffect(() => {
        const wanted = restoring.current;
        if (!wanted) return undefined;
        open(wanted);
        const giveUp = window.setTimeout(() => { restoring.current = null; }, 2000);
        return () => window.clearTimeout(giveUp);
    }, [open]);
    // After every render: the chat's address writer may have dropped the query since.
    useEffect(() => {
        if (id) restoring.current = null;
        else if (restoring.current) return;
        const { pathname, search, hash } = window.location;
        const next = withDocumentId(search, id);
        if (next === search) return;
        window.history.replaceState(window.history.state, '', `${pathname}${next}${hash}`);
    });
}
