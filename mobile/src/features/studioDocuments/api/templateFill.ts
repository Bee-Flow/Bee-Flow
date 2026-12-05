/**
 * The fill-in form's routes (server/routes/studioDocuments/templateValues.mts,
 * valueRequests.mts):
 *
 *   GET    /:id                         the document: fields, values and the team's part in settings
 *   PUT    /:id/values                  { values, finish?, dismiss? } → where the filling stands (+ rejected)
 *   POST   /:id/values/review           {} → the assistant's final check, in `review`
 *   GET    /:id/values/preview          → { html, gaps }
 *   POST   /:id/values/propose          { source: { kind, id } } → { source, proposals }: nothing saved
 *   POST   /:id/value-requests          { fields, assigneeIds, message? }
 *   POST   /:id/value-requests/:rid/close
 *   POST   /:id/field-notes             { key?, text }
 *   DELETE /:id/field-notes/:noteId
 *
 * And the people of the project a document is filed in (GET
 * /api/projects/:id/members), by name only: who may be asked for a field.
 */

import { api } from '@/core/api/client';

import {
    fillDocumentOf,
    previewOf,
    progressOf,
    proposalsOf,
    teamOf,
    type FillDocument,
    type FillProgress,
    type FillProposals,
    type FillSourceKind,
    type FillTeam,
    type FilledPreview,
} from './fillReaders';

const doc = (id: string) => `/api/studio-documents/${encodeURIComponent(id)}`;

export interface SaveOptions {
    /** Mark it finished when nothing required is missing. */
    finish?: boolean;
    /** Take the final check's remark off these fields: the person keeps their value. */
    dismiss?: string[];
}

export async function loadFillDocument(id: string, signal?: AbortSignal): Promise<FillDocument> {
    return fillDocumentOf(await api.get<unknown>(doc(id), { signal }), id);
}

export async function saveFillValues(id: string, values: Record<string, unknown>, options: SaveOptions = {}): Promise<FillProgress> {
    const body = { values, ...(options.finish ? { finish: true } : {}), ...(options.dismiss?.length ? { dismiss: options.dismiss } : {}) };
    return progressOf(await api.put<unknown>(`${doc(id)}/values`, body));
}

export async function reviewFill(id: string): Promise<FillProgress> {
    return progressOf(await api.post<unknown>(`${doc(id)}/values/review`, {}));
}

export async function fillPreview(id: string, signal?: AbortSignal): Promise<FilledPreview> {
    return previewOf(await api.get<unknown>(`${doc(id)}/values/preview`, { signal }));
}

export async function proposeFromSource(id: string, source: { kind: FillSourceKind; id: string }): Promise<FillProposals> {
    return proposalsOf(await api.post<unknown>(`${doc(id)}/values/propose`, { source }), source.kind);
}

export async function askColleagues(id: string, fields: string[], assigneeIds: string[], message?: string): Promise<FillTeam> {
    const body = { fields, assigneeIds, ...(message?.trim() ? { message: message.trim() } : {}) };
    return teamOf(await api.post<unknown>(`${doc(id)}/value-requests`, body));
}

export async function closeValueRequest(id: string, requestId: string): Promise<FillTeam> {
    return teamOf(await api.post<unknown>(`${doc(id)}/value-requests/${encodeURIComponent(requestId)}/close`, {}));
}

export async function addFieldNote(id: string, key: string, noteText: string): Promise<FillTeam> {
    return teamOf(await api.post<unknown>(`${doc(id)}/field-notes`, { ...(key ? { key } : {}), text: noteText }));
}

export async function removeFieldNote(id: string, noteId: string): Promise<FillTeam> {
    return teamOf(await api.delete<unknown>(`${doc(id)}/field-notes/${encodeURIComponent(noteId)}`));
}

/** The project's people as the form needs them: who owns it, who may edit it, and their names. */
export interface ProjectPeople {
    ownerId: string;
    editors: string[];
    names: Record<string, string>;
}

/** The part of the project's member list the shared fill-in model reads. */
export interface ProjectMembers {
    ownerId: string;
    members: { sharedWithType: string; permission: string; sharedWithId: string }[];
    people: Record<string, { name?: string }>;
}

/** The project's people as the member list the shared fill-in model reads. */
export function membersOf(people: ProjectPeople | undefined): ProjectMembers | undefined {
    if (!people) return undefined;
    return {
        ownerId: people.ownerId,
        members: people.editors.map((id) => ({ sharedWithType: 'user', permission: 'editor', sharedWithId: id })),
        people: Object.fromEntries(Object.entries(people.names).map(([id, name]) => [id, { name }])),
    };
}

type Loose = Record<string, unknown>;
const isObject = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);

export function readProjectPeople(raw: unknown): ProjectPeople {
    const b = isObject(raw) ? raw : {};
    const editors = (Array.isArray(b.members) ? b.members : [])
        .filter((m): m is Loose => isObject(m) && m.sharedWithType === 'user' && m.permission === 'editor' && typeof m.sharedWithId === 'string')
        .map((m) => m.sharedWithId as string);
    const names: Record<string, string> = {};
    for (const [id, person] of Object.entries(isObject(b.people) ? b.people : {})) {
        if (isObject(person) && typeof person.name === 'string' && person.name) names[id] = person.name;
    }
    return { ownerId: typeof b.ownerId === 'string' ? b.ownerId : '', editors, names };
}

export async function loadProjectPeople(projectId: string, signal?: AbortSignal): Promise<ProjectPeople> {
    return readProjectPeople(await api.get<unknown>(`/api/projects/${encodeURIComponent(projectId)}/members`, { signal }));
}
