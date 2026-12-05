/**
 * Filling in a template together: who filled in which field, requests to
 * colleagues for the fields only they know, the notes people leave each other
 * and the assistant's final check (server/core/documents/fillTogether.mts).
 *
 *   POST   /api/studio-documents/:id/value-requests                   { fields, assigneeIds, message? }
 *   POST   /api/studio-documents/:id/value-requests/:requestId/close
 *   POST   /api/studio-documents/:id/field-notes                      { key?, text }
 *   DELETE /api/studio-documents/:id/field-notes/:noteId
 *
 * Each answers where the filling stands with these four next to it; the
 * document's GET carries them in its settings (valueRequests, filledBy,
 * fieldNotes, fillReview).
 */
import { apiJson } from './typedRequest';
import { teamOf, type FillTeam } from './templateFillShape';

export { NO_TEAM, isOpenRequest, teamOf } from './templateFillShape';
export type { FieldNote, FilledBy, FillFinding, FillTeam, ValueRequest } from './templateFillShape';

/** What people do together on a form besides filling in; a test hands in its own. */
export interface FillTeamApi {
    ask: (id: string, fields: string[], assigneeIds: string[], message?: string) => Promise<FillTeam>;
    closeRequest: (id: string, requestId: string) => Promise<FillTeam>;
    addNote: (id: string, key: string, text: string) => Promise<FillTeam>;
    removeNote: (id: string, noteId: string) => Promise<FillTeam>;
}

async function askColleagues(id: string, fields: string[], assigneeIds: string[], message?: string): Promise<FillTeam> {
    return teamOf(await apiJson('POST /api/studio-documents/{id}/value-requests', {
        params: { id }, body: { fields, assigneeIds, ...(message?.trim() ? { message: message.trim() } : {}) },
    }));
}

async function closeValueRequest(id: string, requestId: string): Promise<FillTeam> {
    return teamOf(await apiJson('POST /api/studio-documents/{id}/value-requests/{requestId}/close', { params: { id, requestId }, body: {} }));
}

async function addFieldNote(id: string, key: string, text: string): Promise<FillTeam> {
    return teamOf(await apiJson('POST /api/studio-documents/{id}/field-notes', { params: { id }, body: { ...(key ? { key } : {}), text } }));
}

async function removeFieldNote(id: string, noteId: string): Promise<FillTeam> {
    return teamOf(await apiJson('DELETE /api/studio-documents/{id}/field-notes/{noteId}', { params: { id, noteId } }));
}

export const fillTeamApi: FillTeamApi = { ask: askColleagues, closeRequest: closeValueRequest, addNote: addFieldNote, removeNote: removeFieldNote };
