/**
 * The document a person started and never touched, offered again when they
 * start the same thing in the same place: "New page" three times made three
 * empty "Untitled page"s. Nothing is ever removed here; a document with
 * anything in it (a revision, a name, a share, a filled cell) is never one.
 */

import { createRequire } from 'node:module';
import type { UntouchedQuery } from '../stores/document/libraryExtras.mts';

const nodeRequire = createRequire(import.meta.url);

type Doc = { id: string; userId: string; docType: string; bodyHtml?: string; settings?: unknown };

export interface UntouchedDeps {
    store: { untouchedIds: (q: UntouchedQuery) => Promise<string[]>; getDocument: (id: string, userId: string) => Promise<Doc | null> };
    cells: { readSheet: (ownerId: string, tableId: string) => Promise<{ cells: Record<string, string> }> };
    tabsOf: (doc: Doc) => Array<{ datatableId: string }>;
}

const realDeps = (): UntouchedDeps => ({
    store: nodeRequire('../stores/documentStore') as UntouchedDeps['store'],
    cells: nodeRequire('../core/documents/sheetCells') as UntouchedDeps['cells'],
    tabsOf: (nodeRequire('../stores/lib/sheetDocument') as { sheetTabsOf: UntouchedDeps['tabsOf'] }).sheetTabsOf,
});

const DEFAULT_TYPE = 'document';

/** Whether nothing is typed in any cell of the sheet; one whose cells cannot be read counts as filled in. */
async function isEmptySheet(doc: Doc, deps: UntouchedDeps): Promise<boolean> {
    try {
        for (const tab of deps.tabsOf(doc)) {
            const { cells } = await deps.cells.readSheet(doc.userId, tab.datatableId);
            if (Object.values(cells).some((v) => String(v ?? '') !== '')) return false;
        }
        return true;
    } catch {
        return false;
    }
}

/** Whether the body holds nothing: no text, no picture, no table. A document can be made with its text in it (a connected app), untouched since. */
const isBlank = (body: string | undefined): boolean =>
    ['<p>', '</p>', '<br>', '<br/>', '<br />', '&nbsp;'].reduce((left, empty) => left.replaceAll(empty, ''), body || '').trim() === '';

export async function findUntouched(
    place: { userId: string; name: unknown; folderId?: string | null; projectId: string | null },
    docType?: string,
    deps: UntouchedDeps = realDeps(),
): Promise<Doc | null> {
    const name = typeof place.name === 'string' ? place.name.trim() : '';
    if (!name) return null;
    const ids = await deps.store.untouchedIds({ userId: place.userId, name, docType: docType || DEFAULT_TYPE, folderId: place.folderId || null, projectId: place.projectId });
    for (const id of ids) {
        const doc = await deps.store.getDocument(id, place.userId);
        if (doc && isBlank(doc.bodyHtml) && (doc.docType !== 'spreadsheet' || await isEmptySheet(doc, deps))) return doc;
    }
    return null;
}
