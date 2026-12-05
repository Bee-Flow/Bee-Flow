/**
 * The Library's reads. The reference files are read again every few seconds
 * while one of them is still being read and indexed, and not otherwise.
 */

import { useQuery } from '@tanstack/react-query';

import { listDocumentFolders, listProjectFiles } from '../api/endpoints';
import { libraryKeys } from '../api/keys';

const PROCESSING_POLL_MS = 5_000;

export function useDocumentFolders(projectId: string) {
    return useQuery({
        queryKey: libraryKeys.folders(projectId),
        queryFn: ({ signal }) => listDocumentFolders(projectId, signal),
        enabled: Boolean(projectId),
        staleTime: 30_000,
    });
}

export function useProjectFiles(projectId: string) {
    return useQuery({
        queryKey: libraryKeys.files(projectId),
        queryFn: ({ signal }) => listProjectFiles(projectId, signal),
        enabled: Boolean(projectId),
        refetchInterval: (query) => (query.state.data?.files.some((f) => f.status === 'processing') ? PROCESSING_POLL_MS : false),
    });
}
