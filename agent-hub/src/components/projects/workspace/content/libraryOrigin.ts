// Where a project's Library was when a document, notebook or file was opened from it, so going back shows that again:
// everything, or the documents only. Kept while the app is open; a deep link has none and goes back to the documents.

import type { ContentTabProps } from './types';

type LibraryRoute = 'library' | 'documents';

const origins = new Map<string, LibraryRoute>();

export function rememberLibraryOrigin(projectId: string, route: LibraryRoute): void {
    origins.set(projectId, route);
}

/** Back to the part of the Library the document was opened from. */
export function backToLibrary({ projectId, onOpenSub, onOpenTab }: Pick<ContentTabProps, 'projectId' | 'onOpenSub' | 'onOpenTab'>) {
    const origin = origins.get(projectId);
    if (origin && onOpenTab) onOpenTab(origin, null);
    else onOpenSub(null);
}
