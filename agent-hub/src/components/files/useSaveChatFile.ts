// "Save to Documents" for a file of a chat: every version of it is kept in the library (in the chat's project when
// the chat is in one), the chat keeps its own. Says so, or why not (already there, not an editor of the project).
import { useQueryClient } from '@tanstack/react-query';
import { saveChatFile } from '@/api/libraryFilesApi';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { libraryFileErrorText } from './libraryFileError';

export interface ChatFileToSave { conversationId: string; name: string; projectId?: string | null }

export function useSaveChatFile(): (file: ChatFileToSave) => Promise<boolean> {
    const { t } = useTranslation();
    const qc = useQueryClient();
    return async ({ conversationId, name, projectId }) => {
        try {
            const saved = await saveChatFile({ conversationId, name, ...(projectId ? { projectId } : {}) });
            void qc.invalidateQueries({ queryKey: ['studio-documents'] });
            // Saved before: the same library file, with the chat's newer versions added to it.
            if (saved.alreadyInDocuments) {
                toast.info(t('library_files.errors.already_in_documents', 'This file is already in Documents.'));
                return true;
            }
            toast.success(projectId
                ? t('documents_overview.saved_to_project', '"{name}" is in the project\'s Library.', { name })
                : t('documents_overview.saved', '"{name}" is in Documents.', { name }));
            return true;
        } catch (e) {
            toast.error(libraryFileErrorText(t, e));
            return false;
        }
    };
}
