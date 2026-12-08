/**
 * Real files in the Documents library (Word, Excel, PowerPoint, PDF and
 * pictures kept as they are, with their versions):
 * server/routes/studioDocuments/libraryFiles.mts.
 *
 *   POST /files                 multipart `file` → 201 { document }
 *   POST /files/new             { kind, name, sheetName } → { document, conversationId }: an empty file, opened in a chat
 *   GET  /:id/file              → { document, versions, canEdit }
 *   GET  /:id/file/download     the bytes of a version (?version=N, the newest without)
 *   POST /:id/file/versions     multipart `file` → the next version
 *   POST /:id/file/restore      { version } → that version again, as the newest
 *   POST /:id/file/convert      { version? } → 201 { document }: a page made from a Word or PDF file
 *   POST /:id/file/chat         {} → { conversationId }: "Ask Bee", the file put into a new chat
 *
 * And the PDF a converter makes of a stored version (server/routes/filePreviews.mts):
 * GET /api/file-previews?file=<storageKey>&part=pdf answers the PDF, 202 while it is
 * being made, 503 (no converter) or 415 (never previewed) when there is none.
 */

import { ApiError, api } from '@/core/api/client';
import { downloadToCache } from '@/core/api/downloadFile';
import { shareServerFile } from '@/core/api/shareFile';
import { uploadFile, type UploadFile, type UploadProgress } from '@/core/api/xhrUpload';

import { readFileView, type LibraryFileView } from './libraryReaders';
import { readDocument } from './readers';
import type { StudioDocument } from '../model/types';

const BASE = '/api/studio-documents';
const filePath = (id: string) => `${BASE}/${encodeURIComponent(id)}/file`;

/** The server's own cap applies (DOCUMENTS_FILE_MAX_MB, 0 = none): the phone does not guess it. */
const NO_CLIENT_CAP = Number.MAX_SAFE_INTEGER;

export async function getLibraryFile(id: string, signal?: AbortSignal): Promise<LibraryFileView | null> {
    return readFileView(await api.get<unknown>(filePath(id), { signal }));
}

/** The longest name the server keeps (UploadBody's `name`). */
const MAX_NAME = 400;

export async function uploadLibraryFile(file: UploadFile, onProgress?: (p: UploadProgress) => void): Promise<StudioDocument | null> {
    // The name as its own field, as on the web: the file part's name arrives
    // percent-encoded ("Offerte%20%C3%A9%C3%A9n.docx"), and the server titles
    // the file with it only when no name was sent.
    const extra = { name: file.name.slice(0, MAX_NAME) };
    const answer = await uploadFile<unknown>({ path: `${BASE}/files`, field: 'file', maxBytes: NO_CLIENT_CAP, extra }, file, { onProgress });
    return readDocument(answer);
}

export async function uploadFileVersion(id: string, file: UploadFile): Promise<void> {
    await uploadFile<unknown>({ path: `${filePath(id)}/versions`, field: 'file', maxBytes: NO_CLIENT_CAP }, file);
}

export async function restoreFileVersion(id: string, version: number): Promise<void> {
    await api.post(`${filePath(id)}/restore`, { version });
}

/** A page to type in, made from a Word or PDF file; the file stays as it is. */
export async function convertFileToPage(id: string, version: number | null): Promise<StudioDocument | null> {
    return readDocument(await api.post<unknown>(`${filePath(id)}/convert`, version === null ? {} : { version }));
}

const conversationOf = (raw: unknown): string => {
    const id = raw && typeof raw === 'object' ? (raw as { conversationId?: unknown }).conversationId : undefined;
    if (typeof id !== 'string' || !id) throw new ApiError('The chat could not be started.');
    return id;
};

/** "Ask Bee": the file put into a new regular chat; the chat's id. */
export async function askAboutFile(id: string): Promise<string> {
    return conversationOf(await api.post<unknown>(`${filePath(id)}/chat`, {}));
}

export type BlankFileKind = 'word' | 'excel' | 'powerpoint';

/** An empty Word, Excel or PowerPoint file, and the chat it opens in. */
export async function startBlankFile(input: { kind: BlankFileKind; name: string; sheetName: string }): Promise<{ documentId: string; conversationId: string }> {
    const answer = await api.post<unknown>(`${BASE}/files/new`, input);
    return { documentId: readDocument(answer)?.id ?? '', conversationId: conversationOf(answer) };
}

/** A version's bytes (the newest without one), to the share sheet. */
export function shareFileVersion(id: string, fileName: string, mimeType: string, version: number | null): Promise<string> {
    const query = version === null ? '' : `?version=${version}`;
    return shareServerFile(`${filePath(id)}/download${query}`, fileName, mimeType);
}

export type Rendition = { kind: 'ready'; uri: string } | { kind: 'unavailable' };

const FIRST_WAIT_MS = 500;
const MAX_WAIT_MS = 3000;
/** How long the phone waits for a converter before it says so. */
const GIVE_UP_MS = 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The PDF of a stored version, as the converter makes it: asked again while
 * the server says it is on its way (a 202 is JSON, not the PDF), half a second
 * growing to three; `unavailable` when this server cannot make one.
 */
export function fetchPdfRendition(storageKey: string, fileName: string, signal?: AbortSignal): Promise<Rendition> {
    return fetchPdfAt(`/api/file-previews?file=${encodeURIComponent(storageKey)}&part=pdf`, fileName, signal);
}

/** The same wait for any route that answers a converter's PDF that way (a connected folder's preview too). */
export async function fetchPdfAt(path: string, fileName: string, signal?: AbortSignal): Promise<Rendition> {
    const started = Date.now();
    for (let tries = 0; Date.now() - started < GIVE_UP_MS; tries += 1) {
        try {
            const got = await downloadToCache(path, fileName, { signal, sessionScoped: true });
            if (!got.contentType?.includes('json')) return { kind: 'ready', uri: got.uri };
        } catch (err) {
            if (err instanceof ApiError && (err.status === 503 || err.status === 415)) return { kind: 'unavailable' };
            throw err;
        }
        if (signal?.aborted) break;
        await sleep(Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 1.6 ** tries));
    }
    return { kind: 'unavailable' };
}
