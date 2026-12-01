/**
 * The library's own acts on a document (server/routes/studioDocuments/libraryItems.mts):
 *
 *   POST   /api/studio-documents/import-file          a Word or PDF file as a new page
 *   PATCH  /api/studio-documents/folders/:folderId    { name }
 *   DELETE /api/studio-documents/:id/permanently      an archived document, for good
 */
import { apiJson, apiRequest } from './typedRequest';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const IMPORT_TYPES: Record<string, string> = { '.docx': DOCX_MIME, '.pdf': 'application/pdf' };

/** What the file picker offers. */
export const IMPORT_ACCEPT = `.docx,.pdf,${Object.values(IMPORT_TYPES).join(',')}`;

/** The type a file is imported as, by its extension (a browser often reports none for a Word file); null when it cannot be imported. */
function importTypeOf(name: string): string | null {
    const lower = name.toLowerCase();
    const extension = Object.keys(IMPORT_TYPES).find((ext) => lower.endsWith(ext));
    return extension ? IMPORT_TYPES[extension] : null;
}

export const canImportFile = (file: Pick<File, 'name'>): boolean => importTypeOf(file.name) !== null;

export interface ImportedDocument { id: string; name: string; picturesLeftOut: boolean }

export async function importDocumentFile(file: File, folderId?: string): Promise<ImportedDocument> {
    const form = new FormData();
    // The fields go before the file: the server reads them with it.
    form.append('name', file.name.slice(0, 400));
    if (folderId) form.append('folderId', folderId);
    form.append('file', new File([file], file.name, { type: importTypeOf(file.name) || file.type }));
    const res = await apiRequest('POST /api/studio-documents/import-file', { init: { body: form } });
    const body = (await res.json()) as { document: { id: string; name: string }; picturesLeftOut?: boolean };
    return { id: body.document.id, name: body.document.name, picturesLeftOut: body.picturesLeftOut === true };
}

export async function renameLibraryFolder(folderId: string, name: string): Promise<void> {
    await apiJson('PATCH /api/studio-documents/folders/{folderId}', { params: { folderId }, body: { name } });
}

export async function deleteDocumentForGood(id: string): Promise<void> {
    await apiJson('DELETE /api/studio-documents/{id}/permanently', { params: { id } });
}
