// "Upload a file" and files dropped on the list: each is kept in Documents as the file it is (in the open folder),
// and the list shows it at once. A file the library does not keep (a type it does not take, macros, too large) is
// named with the server's own sentence; the others are still added.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { addLibraryFile } from '@/api/libraryFilesApi';
import { libraryFileErrorText } from '@/components/files/libraryFileError';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { docKeys } from '../documentQueries';

export function useAddFiles(folderId: string | undefined) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const [adding, setAdding] = useState(0);
    const add = async (files: readonly File[]): Promise<number> => {
        if (!files.length) return 0;
        setAdding(files.length);
        let added = 0;
        for (const file of files) {
            try {
                await addLibraryFile(file, folderId ? { folderId } : {});
                added += 1;
            } catch (e) {
                toast.error(t('documents_overview.add_failed', '"{name}" was not added: {reason}', { name: file.name, reason: libraryFileErrorText(t, e) }));
            }
        }
        setAdding(0);
        if (added) {
            await qc.invalidateQueries({ queryKey: docKeys.all });
            toast.success(added === 1 ? t('documents_overview.added_one', 'The file is in Documents.') : t('documents_overview.added', '{count} files are in Documents.', { count: added }));
        }
        return added;
    };
    return { add, adding };
}
