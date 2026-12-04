// "Upload a file" and files dropped on the list: each is kept in Documents as the file it is (in the open folder, or
// filed into a project), and the list shows it at once. A file the library does not keep (a type it does not take, macros, too large) is
// named with the server's own sentence; the others are still added. A file with the name of a file already in that
// place asks first: a new version of that file, or a separate file (`sameName` finds it; the page draws `question`).
import { createElement, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { addLibraryFile, addLibraryFileVersion } from '@/api/libraryFilesApi';
import { libraryFileErrorText } from '@/components/files/libraryFileError';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { docKeys } from '../documentQueries';
import SameNameQuestion, { type SameNameAnswer } from './SameNameQuestion';

export interface AddFilesOptions {
    folderId?: string;
    /** What happens with each file that came in (a project files it); a failure here names the file. */
    onAdded?: (doc: { id: string; name: string }) => Promise<unknown>;
    /** The file already in this place under this name, if any (its next version is offered). */
    sameName?: (name: string) => { id: string; name: string } | undefined;
    /** Something went in (a file of its own or a new version of one): what lists it besides Documents reads it again. */
    onChanged?: () => Promise<unknown>;
}

interface Asking { name: string; resolve: (answer: SameNameAnswer) => void }

/** What became of one file: a file of its own, a new version of another, or nothing (the person let it go). */
type Outcome = 'file' | 'version' | 'none';

export function useAddFiles({ folderId, onAdded, sameName, onChanged }: AddFilesOptions = {}) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const [adding, setAdding] = useState(0);
    const [asking, setAsking] = useState<Asking | null>(null);
    // How many times files went in: the list puts what the person just added in its place, not where it was.
    const [done, setDone] = useState(0);
    const ask = (name: string) => new Promise<SameNameAnswer>((resolve) => setAsking({ name, resolve }));
    const addOne = async (file: File): Promise<Outcome> => {
        const twin = sameName?.(file.name);
        const answer = twin ? await ask(twin.name) : 'separate';
        setAsking(null);
        if (answer === 'skip') return 'none';
        if (answer === 'version' && twin) {
            const made = await addLibraryFileVersion(twin.id, file);
            // The same bytes again add nothing: said so until the person closes it, with the version it already is.
            if (made.file.added) toast.success(t('documents_overview.version_added', 'Version {version} of "{name}" is in Documents.', { version: made.file.version, name: twin.name }));
            else toast.info(t('documents_overview.version_same_as', '"{name}" already is exactly this file, version {version}: no new version was added.', { version: made.file.version, name: twin.name }), 0);
            return 'version';
        }
        const doc = await addLibraryFile(file, folderId ? { folderId } : {});
        await onAdded?.(doc);
        return 'file';
    };
    const add = async (files: readonly File[]): Promise<number> => {
        if (!files.length) return 0;
        setAdding(files.length);
        const outcomes: Outcome[] = [];
        for (const file of files) {
            try {
                outcomes.push(await addOne(file));
            } catch (e) {
                toast.error(t('documents_overview.add_failed', '"{name}" was not added: {reason}', { name: file.name, reason: libraryFileErrorText(t, e) }));
            }
        }
        setAdding(0);
        const kept = outcomes.filter((o) => o !== 'none').length;
        const separate = outcomes.filter((o) => o === 'file').length;
        if (kept) {
            await Promise.all([qc.invalidateQueries({ queryKey: docKeys.all }), onChanged?.()]);
            setDone((n) => n + 1);
        }
        if (separate) toast.success(separate === 1 ? t('documents_overview.added_one', 'The file is in Documents.') : t('documents_overview.added', '{count} files are in Documents.', { count: separate }));
        return kept;
    };
    const question: ReactNode = asking ? createElement(SameNameQuestion, { name: asking.name, onAnswer: asking.resolve }) : null;
    return { add, adding, question, done };
}
