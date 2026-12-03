// What a library file's row does: open it (at a version) on the right, a picture too; "Ask Bee" in a regular chat; download the newest version; make a text of it to type in (the file stays), which then opens.
import { convertLibraryFile, downloadLibraryFile } from '@/api/libraryFilesApi';
import { libraryFileErrorText } from '@/components/files/libraryFileError';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import type { LibraryRow } from '../documentQueries';
import { askBeeAboutLibraryFile, askBeeAboutLibraryPicture } from './askBee';
import type { LibraryItem } from './overviewItems';
import type { RowContext } from './OverviewRow';
import type { FileViewer } from './useFileViewer';

export function useLibraryFileActs(viewer: FileViewer, onOpenDocument: (id: string) => void): NonNullable<RowContext['files']> {
    const { t } = useTranslation();
    const fail = (e: unknown) => { toast.error(libraryFileErrorText(t, e)); };
    return {
        open: (item: LibraryItem, version: number | null) => { viewer.openLibrary(item, version); },
        askBee: (row: LibraryRow) => {
            const asked = row.file?.family === 'picture' ? askBeeAboutLibraryPicture(row.id, row.name, null) : askBeeAboutLibraryFile(row.id, row.name);
            asked.catch(fail);
        },
        download: (row: LibraryRow) => { downloadLibraryFile(row.id, null, row.name).catch(fail); },
        convert: (row: LibraryRow) => {
            convertLibraryFile(row.id).then((made) => {
                toast.success(t('documents_overview.converted', 'A text was made from "{name}". The file stays as it is.', { name: row.name }));
                onOpenDocument(made.id);
            }, fail);
        },
    };
}
