// A Word or PDF file as a document: picked, or dropped on the library or a project's Library. One file opens when it
// is in; of several, the list shows them and a line says how many. A file of another kind is named and left out.

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { canImportFile, importDocumentFile, type ImportedDocument } from '@/api/documentLibraryApi';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { projectErrorText } from '@/components/projects/workspace/projectErrorText';
import { errorStatus } from '@/utils/caughtError';
import { docKeys } from '../documentQueries';

interface Options {
    folderId?: string;
    onOpen: (id: string) => void;
    /** What happens with each one that came in (a project files it). Failing here keeps the document in one's own library. */
    onImported?: (doc: ImportedDocument) => Promise<unknown>;
}

export default function useDocumentImport({ folderId, onOpen, onImported }: Options) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const [input, setInput] = useState<HTMLInputElement | null>(null);
    const [importing, setImporting] = useState(false);

    const failed = (file: File, e: unknown) => toast.error(errorStatus(e) === 422
        ? t('documents_library.import.unreadable', '"{name}" has no text that can be read. Is it a scan?', { name: file.name })
        : errorStatus(e) === 413
            ? t('documents_library.import.too_large', '"{name}" is too large to import.', { name: file.name })
            : projectErrorText(t, e, t('documents_library.import.failed', '"{name}" could not be imported. Try again.', { name: file.name })));
    const importOne = async (file: File): Promise<ImportedDocument | null> => {
        try {
            const made = await importDocumentFile(file, folderId);
            if (made.picturesLeftOut) toast.info(t('documents_library.import.pictures', '"{name}" is in, without its pictures: they were too large.', { name: file.name }));
            await onImported?.(made);
            return made;
        } catch (e) {
            failed(file, e);
            return null;
        }
    };
    const run = async (files: File[]) => {
        const wrong = files.find((f) => !canImportFile(f));
        if (wrong) toast.error(t('documents_library.import.wrong_kind', '"{name}" cannot be imported. Choose a Word (.docx) or PDF file.', { name: wrong.name }));
        const batch = files.filter(canImportFile);
        if (!batch.length) return;
        setImporting(true);
        const made: ImportedDocument[] = [];
        // One at a time: the server reads each file, and a burst would only queue there.
        for (const file of batch) {
            const doc = await importOne(file);
            if (doc) made.push(doc);
        }
        setImporting(false);
        await qc.invalidateQueries({ queryKey: docKeys.all });
        if (made.length === 1 && batch.length === 1) onOpen(made[0].id);
        else if (made.length) toast.success(t('documents_library.import.done_many', '{count} documents imported.', { count: made.length }));
    };
    const onPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        void run(files);
    };
    return { setInput, importing, run, onPicked, pick: () => input?.click() };
}
