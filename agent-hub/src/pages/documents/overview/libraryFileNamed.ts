// The file in Documents that a new file would share its name with, in the place it would land (the open folder, or
// none): read from the lists this page has loaded, so asking costs no request.
import type { QueryClient } from '@tanstack/react-query';
import { docKeys, type LibraryRow } from '../documentQueries';

function rowsOf(data: unknown): LibraryRow[] {
    if (!data || typeof data !== 'object') return [];
    const pages = (data as { pages?: unknown }).pages;
    if (!Array.isArray(pages)) return [];
    return pages.flatMap((page) => (Array.isArray((page as { documents?: unknown })?.documents) ? (page as { documents: LibraryRow[] }).documents : []));
}

/** A file of the reader's own in this folder ('' for none) with this name, if the loaded lists have one. */
export function libraryFileNamed(qc: QueryClient, name: string, folderId: string, me: string | null): LibraryRow | undefined {
    const wanted = name.trim().toLowerCase();
    for (const [, data] of qc.getQueriesData({ queryKey: docKeys.all })) {
        const hit = rowsOf(data).find((r) => r.docType === 'file' && !r.archived && !r.projectId && (!me || r.userId === me)
            && (r.folderId || '') === folderId && r.name.trim().toLowerCase() === wanted);
        if (hit) return hit;
    }
    return undefined;
}
