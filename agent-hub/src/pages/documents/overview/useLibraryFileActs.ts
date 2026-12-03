// What a library file's row does: open it (at a version) on the right, a picture in the picture viewer; "Ask Bee" in
// a regular chat; download the newest version; make a text of it to type in (the file stays), which then opens.
import { convertLibraryFile, downloadLibraryFile, libraryFileDownloadUrl } from '@/api/libraryFilesApi';
import { libraryFileErrorText } from '@/components/files/libraryFileError';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import type { LibraryRow } from '../documentQueries';
import { askBeeAboutLibraryFile } from './askBee';
import type { LibraryItem } from './overviewItems';
import type { RowContext } from './OverviewRow';
import type { FileViewer } from './useFileViewer';

export function useLibraryFileActs(viewer: FileViewer, onOpenDocument: (id: string) => void): NonNullable<RowContext['files']> {
    const { t } = useTranslation();
    const fail = (e: unknown) => { toast.error(libraryFileErrorText(t, e)); };
    return {
        open: (item: LibraryItem, version: number | null) => {
            if (item.row.file?.family === 'picture') viewer.showPicture(libraryFileDownloadUrl(item.row.id, version), item.name);
            else viewer.openLibrary(item, version);
        },
        askBee: (row: LibraryRow) => { askBeeAboutLibraryFile(row.id, row.name).catch(fail); },
        download: (row: LibraryRow) => { downloadLibraryFile(row.id, null, row.name).catch(fail); },
        convert: (row: LibraryRow) => {
            convertLibraryFile(row.id).then((made) => {
                toast.success(t('documents_overview.converted', 'A text was made from "{name}". The file stays as it is.', { name: row.name }));
                onOpenDocument(made.id);
            }, fail);
        },
    };
}
