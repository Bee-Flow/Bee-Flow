// Real files in the Documents library (server/routes/studioDocuments/libraryFiles.mts): a file row is a document
// with `docType: 'file'`; its versions, bytes, restore, the text made from it, "Ask Bee" and saving a chat's file.
//
//   POST /api/studio-documents/files                  a file added (multipart), kept as it is
//   POST /api/studio-documents/files/from-chat        a chat's file (every version of it) into the library
//   GET  /api/studio-documents/:id/file               the file and its versions
//   GET  /api/studio-documents/:id/file/download      the bytes of a version (the newest without one)
//   POST /api/studio-documents/:id/file/restore       a version back as the newest
//   POST /api/studio-documents/:id/file/convert       a text (a page) made from it; the file stays
//   POST /api/studio-documents/:id/file/chat          a regular chat with the file in it
import { nameFromDisposition } from './kbOriginal';
import { apiFetch, apiJson, apiRequest, apiUrl } from './typedRequest';

/** What a list row of a file says about it. */
export interface FileFacts {
    format: string;
    family: 'word' | 'excel' | 'powerpoint' | 'pdf' | 'picture';
    version: number;
    size: number;
    /** The name cannot be opened in this session (zero-knowledge key not loaded). */
    locked?: boolean;
    /** Where the file came from: added, or kept from a chat (that chat, its title, and the chat's file line it is). */
    origin?: { kind: string; conversationTitle?: string; conversationId?: string; line?: string };
}

/** One version of a library file. */
export interface LibraryFileVersion {
    version: number;
    format: string;
    size: number;
    by: 'upload' | 'edit' | 'restore' | 'conversation' | 'import' | 'blank';
    /** A restore: the version it brought back. */
    from?: number | null;
    conversationId?: string | null;
    name?: string | null;
    createdBy?: string | null;
    createdAt?: string;
    storageKey: string;
    url: string;
}

export interface LibraryFileView {
    document: { id: string; name: string; userId?: string; projectId?: string | null; file?: FileFacts & { title?: string } };
    versions: LibraryFileVersion[];
    canEdit: boolean;
}

interface DocumentAnswer { document: { id: string; name: string } & Record<string, unknown> }

/** A stored chat file's bytes, as a file of this name (to attach it to a new chat). */
export async function chatFileBytes(key: string, name: string): Promise<File> {
    const res = await apiRequest('GET /api/storage/file/{fileKey}', { params: { fileKey: key } });
    const blob = await res.blob();
    return new File([blob], name, { type: blob.type || 'application/octet-stream' });
}

/** The kinds "New" starts as a real, empty file. */
export type NewFileKind = 'word' | 'excel' | 'powerpoint';

export interface NewFileAnswer { document: { id: string; name: string }; conversationId: string; card: { officeOf?: { name?: string; version?: number } } & Record<string, unknown> }

/** An empty Word, Excel or PowerPoint file in Documents and the regular chat it opens in. */
export function startNewFile(input: { kind: NewFileKind; name: string; sheetName: string; folderId?: string; projectId?: string }): Promise<NewFileAnswer> {
    return apiJson<'POST /api/studio-documents/files/new', NewFileAnswer>('POST /api/studio-documents/files/new', { body: input });
}

/** The chat of a new, empty file was left without a word: the untouched file goes, with that chat. */
export async function abandonNewFile(documentId: string): Promise<void> {
    await apiRequest('POST /api/studio-documents/files/new/abandon', { body: { documentId } });
}

/** Keep this file in Documents, as it is. */
export async function addLibraryFile(file: File, { folderId }: { folderId?: string } = {}): Promise<DocumentAnswer['document']> {
    const form = new FormData();
    // The fields go before the file: the server reads them with it.
    form.append('name', file.name.slice(0, 400));
    if (folderId) form.append('folderId', folderId);
    form.append('file', file);
    const res = await apiRequest('POST /api/studio-documents/files', { init: { body: form } });
    return ((await res.json()) as DocumentAnswer).document;
}

/** What a new version of a file answers: its newest version, and whether these bytes were new (`added`). */
export interface FileVersionAnswer { document: { id: string; name: string } & Record<string, unknown>; file: { version: number; added: boolean } & Record<string, unknown> }

/** Put this file in as the next version of a file in Documents (the same guards as adding one). */
export async function addLibraryFileVersion(id: string, file: File): Promise<FileVersionAnswer> {
    const form = new FormData();
    form.append('file', file);
    const res = await apiRequest('POST /api/studio-documents/{id}/file/versions', { params: { id }, init: { body: form } });
    return (await res.json()) as FileVersionAnswer;
}

/** A chat's file, every version of it, kept in Documents (or in a project). */
/** A chat file kept in Documents; saved before, the same library file comes back (`alreadyInDocuments`) with the chat's newer versions added. */
export async function saveChatFile(input: { conversationId: string; name: string; projectId?: string; folderId?: string }): Promise<DocumentAnswer & { alreadyInDocuments?: boolean }> {
    return apiJson<'POST /api/studio-documents/files/from-chat', DocumentAnswer & { alreadyInDocuments?: boolean }>('POST /api/studio-documents/files/from-chat', { body: input });
}

export const getLibraryFile = (id: string): Promise<LibraryFileView> => apiJson<'GET /api/studio-documents/{id}/file', LibraryFileView>('GET /api/studio-documents/{id}/file', { params: { id } });

/** Where a version downloads from (the newest without one). */
export function libraryFileDownloadUrl(id: string, version?: number | null): string {
    return apiUrl('GET /api/studio-documents/{id}/file/download', { params: { id }, ...(version ? { query: { version } } : {}) });
}

/** Save a version through the browser, under the name the server gives it. */
export async function downloadLibraryFile(id: string, version: number | null, fallbackName: string): Promise<void> {
    const res = await apiFetch('GET /api/studio-documents/{id}/file/download', { params: { id }, ...(version ? { query: { version } } : {}) });
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = nameFromDisposition(res.headers.get('Content-Disposition')) || fallbackName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A library file's newest bytes, as a file of this name (to attach it to a message). */
export async function libraryFileBytes(id: string, name: string): Promise<File> {
    const res = await apiFetch('GET /api/studio-documents/{id}/file/download', { params: { id } });
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const blob = await res.blob();
    return new File([blob], name, { type: blob.type || 'application/octet-stream' });
}

/** That version again, as the newest: the number it got. */
export async function restoreLibraryFile(id: string, version: number): Promise<number> {
    const body = await apiJson<'POST /api/studio-documents/{id}/file/restore', { version?: number }>('POST /api/studio-documents/{id}/file/restore', { params: { id }, body: { version } });
    return typeof body.version === 'number' ? body.version : 0;
}

/** The file's current version put into this conversation (a card row, as "Ask Bee" puts it in): the row. */
export async function putLibraryFileInChat(id: string, conversationId: string): Promise<Record<string, unknown>> {
    const body = await apiJson<'POST /api/studio-documents/{id}/file/chat', { message?: Record<string, unknown> }>(
        'POST /api/studio-documents/{id}/file/chat', { params: { id }, body: { conversationId } });
    return body.message ?? {};
}

/** A text (a page) made from the file, to type in yourself; the file stays. */
export async function convertLibraryFile(id: string, version?: number | null): Promise<{ id: string; picturesLeftOut: boolean }> {
    const body = await apiJson<'POST /api/studio-documents/{id}/file/convert', { document: { id: string }; picturesLeftOut?: boolean }>(
        'POST /api/studio-documents/{id}/file/convert', { params: { id }, body: version ? { version } : {} });
    return { id: body.document.id, picturesLeftOut: body.picturesLeftOut === true };
}

/** "Ask Bee": a regular chat (a new one unless one is named) with the file in it. */
export async function askBeeAboutFile(id: string): Promise<{ conversationId: string; name: string }> {
    const body = await apiJson<'POST /api/studio-documents/{id}/file/chat', { conversationId: string; card?: { name?: string; officeOf?: { name?: string } } }>(
        'POST /api/studio-documents/{id}/file/chat', { params: { id }, body: {} });
    return { conversationId: body.conversationId, name: body.card?.officeOf?.name || body.card?.name || '' };
}
