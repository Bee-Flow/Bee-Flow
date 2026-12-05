/**
 * "From Documents": a row of the library as the document a chat is about
 * (`sidePanelDocument` on every turn). A notebook's id is a notebook's, not a
 * document's; a presentation is a deck; everything else is a page.
 */

import type { SidePanelDocument } from './types';

export function sidePanelOf(row: { id: string; name?: string; docType?: string }): SidePanelDocument {
    const kind = row.docType === 'notebook' ? 'notebook' : row.docType === 'presentation' ? 'deck' : 'page';
    return { id: row.id, kind, ...(row.name ? { name: row.name } : {}) };
}

/** The `docKind` route param: anything but the three known kinds is left out. */
export function docKindOf(raw: string | undefined): SidePanelDocument['kind'] | undefined {
    return raw === 'notebook' || raw === 'page' || raw === 'deck' ? raw : undefined;
}
