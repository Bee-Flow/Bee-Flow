/**
 * A presentation of the library as its on-screen viewer page (GET /api/studio-documents/:id/preview, without the
 * editing bridge): every slide, composed by the server as Documents shows it. Read with the signed-in person's
 * own access; a document that is gone or not theirs to read is refused (a RefusedError).
 */
import { apiRequest } from './typedRequest';

export async function fetchDeckViewerHtml(documentId: string, signal?: AbortSignal): Promise<string> {
    const res = await apiRequest('GET /api/studio-documents/{id}/preview', { params: { id: documentId }, init: { signal } });
    return res.text();
}
