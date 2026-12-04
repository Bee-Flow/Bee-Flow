/**
 * The library's own acts on a document (server/routes/studioDocuments/libraryItems.mts):
 *
 *   PATCH  /api/studio-documents/folders/:folderId    { name }
 *   DELETE /api/studio-documents/:id/permanently      an archived document, for good
 */
import { apiJson } from './typedRequest';

export async function renameLibraryFolder(folderId: string, name: string): Promise<void> {
    await apiJson('PATCH /api/studio-documents/folders/{folderId}', { params: { folderId }, body: { name } });
}

export async function deleteDocumentForGood(id: string): Promise<void> {
    await apiJson('DELETE /api/studio-documents/{id}/permanently', { params: { id } });
}
