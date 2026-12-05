/**
 * The Library's writes: make, rename and delete a folder, put a document in
 * one (or back at the top), upload and delete a reference file. Each reads
 * its list again afterwards; a placement shows at once and goes back when
 * the server refuses it.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { UploadFile } from '@/core/api/xhrUpload';

import {
    createDocumentFolder,
    deleteDocumentFolder,
    deleteProjectFile,
    placeDocument,
    renameDocumentFolder,
    uploadProjectFile,
} from '../api/endpoints';
import { libraryKeys } from '../api/keys';
import type { DocumentFolders } from '../model/types';

export function useFolderActions(projectId: string) {
    const qc = useQueryClient();
    const key = libraryKeys.folders(projectId);
    const settle = () => qc.invalidateQueries({ queryKey: key });
    const create = useMutation({ mutationFn: (name: string) => createDocumentFolder(projectId, name), onSettled: settle });
    const rename = useMutation({ mutationFn: (v: { folderId: string; name: string }) => renameDocumentFolder(projectId, v.folderId, v.name), onSettled: settle });
    const remove = useMutation({ mutationFn: (folderId: string) => deleteDocumentFolder(projectId, folderId), onSettled: settle });
    const place = useMutation({
        mutationFn: (v: { documentId: string; folderId: string | null }) => placeDocument(projectId, v.documentId, v.folderId),
        onMutate: async (v) => {
            await qc.cancelQueries({ queryKey: key });
            const before = qc.getQueryData<DocumentFolders>(key);
            if (before) {
                const placements = { ...before.placements };
                if (v.folderId) placements[v.documentId] = v.folderId;
                else delete placements[v.documentId];
                qc.setQueryData<DocumentFolders>(key, { ...before, placements });
            }
            return { before };
        },
        onError: (_err, _v, ctx) => {
            if (ctx?.before) qc.setQueryData(key, ctx.before);
        },
        onSettled: settle,
    });
    return { create, rename, remove, place };
}

export function useFileActions(projectId: string) {
    const qc = useQueryClient();
    const settle = () => qc.invalidateQueries({ queryKey: libraryKeys.files(projectId) });
    const upload = useMutation({ mutationFn: (file: UploadFile) => uploadProjectFile(projectId, file), onSettled: settle });
    const remove = useMutation({ mutationFn: (fileId: string) => deleteProjectFile(projectId, fileId), onSettled: settle });
    return { upload, remove };
}
