// "New" → Word, Excel, PowerPoint or PDF, in Documents and in a project's Library: Bee makes it in the regular chat.
// Word, Excel and PowerPoint start as a real, empty file in Documents (in the open folder, or the project) that opens
// beside its new chat, the composer asking what it should become; what Bee changes there is the file's next version.
// A PDF is made from a document, so there is no empty one: a new regular chat starts, its first words typed ("Make a
// PDF of "), and the PDF opens beside it when Bee delivers it.
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { startNewFile, type NewFileKind } from '@/api/libraryFilesApi';
import { askBeeWithFiles } from '@/components/chat/composerHandoff';
import { parkFileOpen } from '@/components/chat/sideFile/fileOpenHandoff';
import { libraryFileErrorText } from '@/components/files/libraryFileError';
import toast from '@/components/shared/Toast';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { navigate } from '@/router/history';
import { conversationPath } from './askBee';

export type NewRealFile = NewFileKind | 'pdf';

const EXTENSION: Readonly<Record<NewFileKind, string>> = { word: 'docx', excel: 'xlsx', powerpoint: 'pptx' };

function untitled(kind: NewFileKind, t: TranslateFn): string {
    if (kind === 'excel') return t('documents_overview.new_file.excel_name', 'Untitled spreadsheet');
    if (kind === 'powerpoint') return t('documents_overview.new_file.powerpoint_name', 'Untitled presentation');
    return t('documents_overview.new_file.word_name', 'Untitled document');
}

/** The names of the documents this page has read (the lists and a project's content), to number a new one. */
function knownNames(qc: QueryClient): Set<string> {
    const names = new Set<string>();
    const add = (list: unknown) => {
        if (!Array.isArray(list)) return;
        for (const d of list as Array<{ name?: unknown }>) if (typeof d?.name === 'string') names.add(d.name.toLowerCase());
    };
    for (const [, data] of qc.getQueriesData<Record<string, unknown>>({})) {
        if (!data || typeof data !== 'object') continue;
        add(data.documents);
        if (Array.isArray(data.pages)) for (const page of data.pages as Array<Record<string, unknown>>) add(page?.documents);
    }
    return names;
}

/** "Untitled document", or "Untitled document 2" and so on when that name is taken. */
export function freeName(base: string, ext: string, taken: ReadonlySet<string>): string {
    if (!taken.has(`${base}.${ext}`.toLowerCase())) return base;
    for (let n = 2; ; n += 1) if (!taken.has(`${base} ${n}.${ext}`.toLowerCase())) return `${base} ${n}`;
}

export function useStartNewFile() {
    const { t } = useTranslation();
    const qc = useQueryClient();
    return async (kind: NewRealFile, place: { folderId?: string; projectId?: string } = {}): Promise<void> => {
        if (kind === 'pdf') {
            askBeeWithFiles([], t('documents_overview.new_file.pdf_seed', 'Make a PDF of '));
            return;
        }
        try {
            const name = freeName(untitled(kind, t), EXTENSION[kind], knownNames(qc));
            const made = await startNewFile({ kind, name, sheetName: t('documents_overview.new_file.sheet_name', 'Sheet1'), ...place });
            parkFileOpen({ conversationId: made.conversationId, name: made.card.officeOf?.name || made.document.name, version: null, fresh: { documentId: made.document.id } });
            navigate(conversationPath({ id: made.conversationId, kind: 'direct' }), { state: { page: 'agents' } });
        } catch (e) {
            toast.error(libraryFileErrorText(t, e));
        }
    };
}
