// What the library's tests do with a row and the controls: a row's actions sit in its menu ("More actions for …"
// on the Documents tab, "Actions for …" on a template card), the archive is a place of the places column, and the
// type chips list what this reader can filter on. `listMock` answers the list the way the server does, with the
// one-row count requests of the type chips told apart.

import { screen, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

type User = ReturnType<typeof userEvent.setup>;

const menuButton = (name: string) => screen.findByRole('button', { name: new RegExp(`^(More actions|Actions) for ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });

/** The labels in a row's menu, which is closed again afterwards. */
export async function rowActions(u: User, name: string): Promise<string[]> {
    await u.click(await menuButton(name));
    const items = screen.getAllByRole('menuitem').map((m) => m.textContent || '');
    await u.keyboard('{Escape}');
    return items;
}

/** Choose an action from a row's menu. */
export async function rowAction(u: User, name: string, item: string): Promise<void> {
    await u.click(await menuButton(name));
    await u.click(await screen.findByRole('menuitem', { name: item }));
}

/** Open the Filter panel of the Templates tab (category, folder), unless it is open already. */
export async function openFilter(u: User): Promise<void> {
    if (screen.queryByRole('dialog', { name: 'Filter documents' })) return;
    await u.click(await screen.findByTestId('documents-filter-button'));
}

/** One of the Filter panel's choices, by its name ("Category", "Folder"). */
export async function filterChoice(u: User, name: string): Promise<HTMLElement> {
    await openFilter(u);
    return within(await screen.findByRole('dialog', { name: 'Filter documents' })).findByRole('combobox', { name });
}

/** The archive: the last place of the places column. */
export async function showArchive(u: User): Promise<void> {
    await u.click(await screen.findByTestId('overview-place-archive'));
}

/** The type chips' labels, without their counts. */
export function chipLabels(): string[] {
    return within(screen.getByRole('radiogroup', { name: 'Type' })).getAllByRole('radio').map((b) => (b.textContent || '').replace(/\d+$/, ''));
}

interface ListAnswer { documents: unknown[]; total: number; people?: Record<string, { name?: string }>; notebooks?: boolean; spreadsheets?: boolean }

/**
 * A stand-in for the list request: `rows(query)` answers the list itself; a type chip's count (`limit: 1`) gets the
 * number of rows of its type that `rows` lists for the same place.
 */
export function listMock(rows: (query: Record<string, unknown>) => ListAnswer | Promise<ListAnswer>) {
    return async (query: Record<string, unknown>) => {
        if (query.limit !== 1) return rows(query);
        const all = await rows({ ...query, limit: 30, offset: 0 });
        return { ...all, documents: all.documents.slice(0, 1) };
    };
}

/** Which rows a family holds: a file by its own family, a Bee Flow kind by what it downloads as. */
const FAMILY_OF: Record<string, (r: { docType: string; file?: { family?: string } }) => boolean> = {
    word: (r) => r.docType === 'page' || r.file?.family === 'word',
    excel: (r) => r.docType === 'spreadsheet' || r.file?.family === 'excel',
    powerpoint: (r) => r.docType === 'presentation' || r.file?.family === 'powerpoint',
    picture: (r) => r.file?.family === 'picture',
    pdf: (r) => r.file?.family === 'pdf' || (r.docType !== 'file' && !['page', 'spreadsheet', 'presentation', 'notebook'].includes(r.docType)),
};

/** The library as the server answers it: narrowed by family (or the notebook type), name search and sort (the rows given are newest first). */
export function libraryServer(rows: ReadonlyArray<{ name: string; docType: string; file?: { family?: string } }>, extra: Record<string, unknown> = {}) {
    return listMock((q) => {
        let docs = rows.filter((r) => (!q.family || FAMILY_OF[String(q.family)]?.(r)) && (!q.docType || r.docType === q.docType));
        if (q.query) docs = docs.filter((r) => r.name.toLowerCase().includes(String(q.query).toLowerCase()));
        if (q.sort === 'name') docs = [...docs].sort((a, b) => a.name.localeCompare(b.name));
        if (q.sort === 'oldest') docs = [...docs].reverse();
        return { documents: docs, total: docs.length, people: {}, notebooks: true, spreadsheets: true, ...extra };
    });
}
