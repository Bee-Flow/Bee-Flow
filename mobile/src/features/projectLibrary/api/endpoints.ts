/**
 * A team project's Library: the folders of its Documents
 * (/api/projects/:id/document-folders, routes/projects/documentFolders.mts)
 * and its reference files (/api/projects/:id/files, routes/projects/
 * workspace.js). Reading is for every member, changing for editors. A folder
 * only orders the Documents; who may open a document stays its own access.
 * Writes never retry.
 */

import { api } from '@/core/api/client';
import { uploadFile, type UploadFile, type UploadProgress } from '@/core/api/xhrUpload';

import { readDocumentFolders, readFileAnswer, readFolderAnswer, readProjectFiles } from './readers';
import type { DocumentFolder, DocumentFolders, ProjectFile, ProjectFiles } from '../model/types';

const projectPath = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}`;
const foldersPath = (projectId: string) => `${projectPath(projectId)}/document-folders`;
const filesPath = (projectId: string) => `${projectPath(projectId)}/files`;

/** The server's own cap on one reference file (routes/projects/workspace.js MAX_FILE_MB). */
export const PROJECT_FILE_MAX_BYTES = 20 * 1024 * 1024;

function answered<T>(value: T | null): T {
    if (!value) throw new Error('The server did not send it back.');
    return value;
}

export async function listDocumentFolders(projectId: string, signal?: AbortSignal): Promise<DocumentFolders> {
    return readDocumentFolders(await api.get<unknown>(foldersPath(projectId), { signal }));
}

export async function createDocumentFolder(projectId: string, name: string): Promise<DocumentFolder> {
    return answered(readFolderAnswer(await api.post<unknown>(foldersPath(projectId), { name })));
}

export async function renameDocumentFolder(projectId: string, folderId: string, name: string): Promise<DocumentFolder> {
    return answered(readFolderAnswer(await api.patch<unknown>(`${foldersPath(projectId)}/${encodeURIComponent(folderId)}`, { name })));
}

export async function deleteDocumentFolder(projectId: string, folderId: string): Promise<void> {
    await api.delete<unknown>(`${foldersPath(projectId)}/${encodeURIComponent(folderId)}`);
}

/** Put a document in a folder, or back at the top with null. */
export async function placeDocument(projectId: string, documentId: string, folderId: string | null): Promise<void> {
    await api.put<unknown>(`${foldersPath(projectId)}/placement`, { documentId, folderId });
}

export async function listProjectFiles(projectId: string, signal?: AbortSignal): Promise<ProjectFiles> {
    return readProjectFiles(await api.get<unknown>(filesPath(projectId), { signal }));
}

/** Upload one reference file (multipart field `file`); it is read and indexed after it lands. */
export async function uploadProjectFile(projectId: string, file: UploadFile, onProgress?: (p: UploadProgress) => void): Promise<ProjectFile> {
    const body = await uploadFile<unknown>({ path: filesPath(projectId), field: 'file', maxBytes: PROJECT_FILE_MAX_BYTES }, file, { onProgress });
    return answered(readFileAnswer(body));
}

export async function deleteProjectFile(projectId: string, fileId: string): Promise<void> {
    await api.delete<unknown>(`${filesPath(projectId)}/${encodeURIComponent(fileId)}`);
}
