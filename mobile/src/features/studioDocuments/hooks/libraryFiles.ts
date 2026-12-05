/**
 * Real files in the library: the file with its versions, and what can be done
 * to it. Every write refreshes the list and the file; screens pass their own
 * feedback as handlers.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { UploadFile } from '@/core/api/xhrUpload';

import { studioDocumentKeys } from '../api/keys';
import {
    askAboutFile,
    convertFileToPage,
    getLibraryFile,
    restoreFileVersion,
    startBlankFile,
    uploadFileVersion,
    uploadLibraryFile,
    type BlankFileKind,
} from '../api/libraryFiles';
import type { StudioDocument } from '../model/types';

interface Handlers<D> {
    onSuccess?: (data: D) => void;
    onError?: (error: Error) => void;
}

export function useLibraryFile(id: string) {
    return useQuery({
        queryKey: studioDocumentKeys.file(id),
        queryFn: ({ signal }) => getLibraryFile(id, signal),
        enabled: id !== '',
    });
}

function useRefresh(id?: string) {
    const queryClient = useQueryClient();
    return () => {
        void queryClient.invalidateQueries({ queryKey: [...studioDocumentKeys.all, 'list'] });
        if (id) void queryClient.invalidateQueries({ queryKey: studioDocumentKeys.file(id) });
    };
}

function useFileWrite<V, D>(write: (input: V) => Promise<D>, handlers: Handlers<D>, id?: string) {
    const refresh = useRefresh(id);
    return useMutation({
        mutationFn: write,
        onSuccess: (data: D) => {
            refresh();
            handlers.onSuccess?.(data);
        },
        onError: handlers.onError,
    });
}

export const useUploadLibraryFile = (handlers: Handlers<StudioDocument | null> = {}) => useFileWrite((file: UploadFile) => uploadLibraryFile(file), handlers);

export const useUploadFileVersion = (id: string, handlers: Handlers<void> = {}) => useFileWrite((file: UploadFile) => uploadFileVersion(id, file), handlers, id);

export const useRestoreFileVersion = (id: string, handlers: Handlers<void> = {}) =>
    useFileWrite((version: number) => restoreFileVersion(id, version), handlers, id);

export const useConvertFile = (id: string, handlers: Handlers<StudioDocument | null> = {}) =>
    useFileWrite((version: number | null) => convertFileToPage(id, version), handlers, id);

export const useAskAboutFile = (handlers: Handlers<string> = {}) => useMutation({ mutationFn: (id: string) => askAboutFile(id), ...handlers });

export const useStartBlankFile = (handlers: Handlers<{ documentId: string; conversationId: string }> = {}) =>
    useFileWrite((input: { kind: BlankFileKind; name: string; sheetName: string }) => startBlankFile(input), handlers);
