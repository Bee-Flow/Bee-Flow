// The library's reads and writes: which page of which list is shown, and the
// actions on it (create, copy, archive, restore, move, categorise, folders).
// Every write refreshes the library's cached lists; the list on screen stays
// put while the next one loads.

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { createDocument, createSpreadsheet, deleteDocument, documentRequest, getDocument, unarchiveDocument, updateDocument } from '../documentsApi';
import { deleteDocumentForGood, renameLibraryFolder } from '@/api/documentLibraryApi';
import { notebookApi } from '@/api/notebookApi';
import { logger } from '@/utils/logger';
import { docKeys, type LibraryFilters, type LibraryRow, type StudioDocument } from '../documentQueries';

export const PAGE_SIZE = 30;
const SEARCH_DEBOUNCE_MS = 250;

export type LibrarySort = NonNullable<LibraryFilters['sort']>;

export type LibraryKind = LibraryFilters['kind'];
/** '' every type; 'page' pages; 'designed' designed documents; 'presentation' decks; 'notebook' notebooks; 'spreadsheet' sheets. */
export type LibraryFormat = '' | 'page' | 'designed' | 'presentation' | 'notebook' | 'spreadsheet';

/**
 * The library's two tabs. Text blocks (the reusable sections) are a kind of the Templates tab, chosen by a chip
 * there (a third tab beside Templates did not say what set it apart).
 */
export type LibraryTab = 'documents' | 'templates';
export const tabOfKind = (kind: LibraryKind): LibraryTab => (kind === 'document' ? 'documents' : 'templates');
export const kindOfTab = (tab: LibraryTab): LibraryKind => (tab === 'documents' ? 'document' : 'template');

/** A library row that is a notebook (its content lives behind /api/notebooks). */
export const isNotebookRow = (row: Pick<LibraryRow, 'docType'>) => row.docType === 'notebook';

/**
 * Whether a type filter means anything in a view. Templates and reusable
 * sections are designed documents or decks, so no page, notebook or
 * spreadsheet is one. The archive is one view over documents (notebooks
 * among them), templates and sections together, so every type filters it.
 */
export function formatApplies(format: LibraryFormat, kind: LibraryKind, archived: boolean): boolean {
    if (archived) return true;
    if (format === 'page' || format === 'spreadsheet' || format === 'notebook') return kind === 'document';
    return true;
}

/** The folder the library was left in, kept for this tab of the browser: a reload opens the same one. */
const FOLDER_KEY = 'documents.folder';
const readFolder = (): string | undefined => { try { return sessionStorage.getItem(FOLDER_KEY) ?? undefined; } catch { return undefined; } };
function keepFolder(id: string | undefined): void {
    try { if (id === undefined) sessionStorage.removeItem(FOLDER_KEY); else sessionStorage.setItem(FOLDER_KEY, id); } catch (err) { logger.debug('folder not kept', err); }
}

export function useLibraryFilters() {
    const [kind, setKind] = useState<LibraryKind>('document');
    const [archived, setArchived] = useState(false);
    const [query, setQuery] = useState('');
    const [debounced, setDebounced] = useState('');
    const [folderId, setFolder] = useState<string | undefined>(readFolder);
    const setFolderId = (id: string | undefined) => { keepFolder(id); setFolder(id); };
    const [visibility, setVisibility] = useState('');
    const [format, setFormat] = useState<LibraryFormat>('');
    const [category, setCategory] = useState('');
    const [sort, setSort] = useState<LibrarySort>('updated');
    const [offset, setOffset] = useState(0);

    useEffect(() => {
        const timer = setTimeout(() => setDebounced(query.trim()), SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [query]);
    // Another filter is another list: back to its first page.
    const [prevKindDeps, setPrevKindDeps] = useState([kind, archived, debounced, folderId, visibility, format, category, sort]);
    if (prevKindDeps[0] !== kind || prevKindDeps[1] !== archived || prevKindDeps[2] !== debounced || prevKindDeps[3] !== folderId || prevKindDeps[4] !== visibility || prevKindDeps[5] !== format || prevKindDeps[6] !== category || prevKindDeps[7] !== sort) {
        setPrevKindDeps([kind, archived, debounced, folderId, visibility, format, category, sort]);
        setOffset(0);
    }

    const filters = useMemo<LibraryFilters>(() => ({
        kind, archived, query: debounced || undefined, folderId, category: category.trim() || undefined,
        // A type that does not apply to this view is no filter (its pill is not shown).
        visibility: visibility || undefined, docType: (formatApplies(format, kind, archived) && format) || undefined, sort, offset, limit: PAGE_SIZE,
    }), [kind, archived, debounced, folderId, category, visibility, format, sort, offset]);

    return {
        filters, kind, setKind, archived, setArchived, query, setQuery, folderId, setFolderId, visibility, setVisibility,
        format, setFormat, category, setCategory, sort, setSort, offset, setOffset,
    };
}

/** What a bulk move or categorise did: the rows filed and the rows the server refused. */
export interface FilingResult { done: string[]; failed: string[] }

/**
 * File rows one after another (a folder, categories). Filing is not an edit:
 * no revision check, and a notebook goes through its own route. A row the
 * server refuses does not stop the rest; the result says which ones.
 */
async function fileRows({ rows, patch }: { rows: LibraryRow[]; patch: Pick<StudioDocument, 'folderId' | 'categories'> }): Promise<FilingResult> {
    const result: FilingResult = { done: [], failed: [] };
    for (const row of rows) {
        try {
            if (isNotebookRow(row)) await documentRequest(`/notebooks/${encodeURIComponent(row.id)}/filing`, patch, 'PATCH');
            else await updateDocument(row.id, { ...patch });
            result.done.push(row.id);
        } catch {
            result.failed.push(row.id);
        }
    }
    return result;
}

interface NotebookCard { id: string; name: string; projectId?: string | null; sourceCount?: number; messageCount?: number; docWordCount?: number; pinned?: boolean }

/** The notebook of this name that was started and never touched; null when there is none (or it cannot be told). */
async function untouchedNotebook(name: string): Promise<NotebookCard | null> {
    const query = new URLSearchParams({ filter: 'empty', search: name, limit: '20' });
    const body = (await notebookApi(`?${query}`).catch(() => null)) as { notebooks?: NotebookCard[] } | null;
    const same = (n: NotebookCard) => n.name === name && !n.projectId && !n.pinned && !n.sourceCount && !n.messageCount && !n.docWordCount;
    return body?.notebooks?.find(same) ?? null;
}

export interface NewDocumentInput { name: string; docType?: string; starterId?: string; bodyHtml?: string; css?: string; locale?: string; kind: LibraryKind; folderId?: string; /** Open the one started here before and never touched, instead of a second one. */ reuseBlank?: boolean }

export function useLibraryActions() {
    const qc = useQueryClient();
    const refresh = () => qc.invalidateQueries({ queryKey: docKeys.all });
    const create = useMutation({
        mutationFn: (input: NewDocumentInput) => createDocument(input) as Promise<StudioDocument>,
        onSuccess: refresh,
    });
    const duplicate = useMutation({
        mutationFn: async (id: string) => ((await documentRequest(`/${encodeURIComponent(id)}/duplicate`, { kind: 'document' })) as { document: StudioDocument }).document,
        onSuccess: refresh,
    });
    const archive = useMutation({ mutationFn: (id: string) => deleteDocument(id) as Promise<boolean>, onSuccess: refresh });
    const unarchive = useMutation({ mutationFn: (id: string) => unarchiveDocument(id) as Promise<StudioDocument>, onSuccess: refresh });
    const bulk = useMutation({ mutationFn: fileRows, onSettled: refresh });
    // A notebook: made in the folder the library shows; archived and restored
    // through its own routes, and deleted for good only from the archive.
    const createNotebook = useMutation({
        mutationFn: async ({ name, folderId }: { name: string; folderId?: string }) => {
            const notebook = await untouchedNotebook(name)
                ?? ((await notebookApi('/', { method: 'POST', body: JSON.stringify({ name }) })) as { notebook: { id: string } }).notebook;
            if (folderId) await documentRequest(`/notebooks/${encodeURIComponent(notebook.id)}/filing`, { folderId }, 'PATCH').catch(() => undefined);
            return notebook;
        },
        onSuccess: refresh,
    });
    const createSheet = useMutation({
        mutationFn: (input: { name: string; folderId?: string }) => createSpreadsheet({ ...input, reuseBlank: true }) as Promise<StudioDocument>,
        onSuccess: refresh,
    });
    const archiveNotebook = useMutation({ mutationFn: (id: string) => documentRequest(`/notebooks/${encodeURIComponent(id)}/archive`, {}, 'POST'), onSuccess: refresh });
    const unarchiveNotebook = useMutation({ mutationFn: (id: string) => documentRequest(`/notebooks/${encodeURIComponent(id)}/unarchive`, {}, 'POST'), onSuccess: refresh });
    const deleteNotebook = useMutation({ mutationFn: (id: string) => documentRequest(`/notebooks/${encodeURIComponent(id)}`, undefined, 'DELETE'), onSuccess: refresh });
    const createFolder = useMutation({
        mutationFn: ({ name, parentId }: { name: string; parentId: string | null }) => documentRequest('/folders', { name, parentId }),
        onSuccess: refresh,
    });
    const renameFolder = useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => renameLibraryFolder(id, name), onSuccess: refresh });
    const deleteForGood = useMutation({ mutationFn: deleteDocumentForGood, onSuccess: refresh });
    // A document's name is content: renamed on its newest revision.
    const rename = useMutation({
        mutationFn: async ({ doc, name }: { doc: { id: string; docType: string }; name: string }) => {
            if (doc.docType === 'notebook') { await notebookApi(`/${encodeURIComponent(doc.id)}`, { method: 'PUT', body: JSON.stringify({ name }) }); return; }
            const latest = (await getDocument(doc.id)) as StudioDocument;
            await updateDocument(doc.id, { name, expectedVersionId: latest.versionId });
        },
        onSuccess: refresh,
    });
    const deleteFolder = useMutation({
        mutationFn: (id: string) => documentRequest(`/folders/${encodeURIComponent(id)}`, undefined, 'DELETE'),
        onSuccess: refresh,
    });
    return { create, createNotebook, createSheet, duplicate, archive, unarchive, archiveNotebook, unarchiveNotebook, deleteNotebook, deleteForGood, rename, bulk, createFolder, renameFolder, deleteFolder };
}
