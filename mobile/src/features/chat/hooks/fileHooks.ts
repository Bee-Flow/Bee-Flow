/**
 * The reads and writes of a chat's files: the PDF rendition of a version (asked
 * again while the server says it is on its way), restoring an older version, and
 * keeping a file in Documents.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { fetchPdfPreview } from '@/core/api/previewFile';
import { useTranslation } from '@/core/i18n';
import { useToast } from '@/shared/ui';

import { invalidateConversation } from './mutations';
import { restoreFileVersion, saveChatFile } from '../api/fileEndpoints';
import { chatKeys, libraryKeys } from '../api/keys';
import { nextPreviewWait } from '../mirror/previewWait';
import { fileErrorText } from '../model/fileErrors';

/** The PDF of a stored version; `waiting` is asked again after a wait that grows, never past three seconds. */
export function useChatFilePdf(storageKey: string | null, fileName: string) {
    return useQuery({
        queryKey: chatKeys.filePdf(storageKey ?? ''),
        queryFn: ({ signal }) => fetchPdfPreview(storageKey as string, fileName, signal),
        enabled: Boolean(storageKey),
        staleTime: Infinity,
        retry: false,
        refetchInterval: (query) => (query.state.data?.kind === 'waiting' ? nextPreviewWait(query.state.dataUpdateCount, query.state.data.retryAfterMs) : false),
    });
}

/** Store an older version again as the newest one. */
export function useRestoreFileVersion(conversationId: string) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (storageKey: string) => restoreFileVersion(storageKey, conversationId),
        onSuccess: () => invalidateConversation(queryClient, conversationId),
    });
}

/** "Save to Documents": says so, or why not. Resolves true when the file is in Documents. */
export function useSaveChatFile() {
    const t = useTranslation();
    const { toast } = useToast();
    const queryClient = useQueryClient();
    const mutation = useMutation({ mutationFn: saveChatFile });
    return async (file: { conversationId: string; name: string; projectId?: string | null }): Promise<boolean> => {
        try {
            const saved = await mutation.mutateAsync(file);
            void queryClient.invalidateQueries({ queryKey: libraryKeys.all });
            if (saved.alreadyInDocuments) toast(t('library_files.errors.already_in_documents', 'This file is already in Documents.'));
            else if (file.projectId) toast(t('documents_overview.saved_to_project', '"{name}" is in the project\'s Library.', { name: file.name }), 'success');
            else toast(t('documents_overview.saved', '"{name}" is in Documents.', { name: file.name }), 'success');
            return true;
        } catch (err) {
            toast(fileErrorText(err, t), 'error');
            return false;
        }
    };
}
