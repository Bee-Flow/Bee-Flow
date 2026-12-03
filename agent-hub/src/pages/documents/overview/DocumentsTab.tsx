// The Documents tab wired to the library: the overview's places in the address (the folder, the archive), each row's
// menu with today's actions and safeguards (useDocumentDialogs), and "Upload a file": the file goes to a new chat,
// attached and open on the right, until Documents keeps real files. Dropping files on the list does the same. The
// hidden field of "Turn a Word or PDF file into a text" (today's import) lives here too.
import type { ChangeEvent, ReactNode, RefObject } from 'react';
import { navigate } from '@/router/history';
import useTranslation from '@/hooks/useTranslation';
import { parkComposerFiles } from '@/components/chat/composerHandoff';
import type { LibraryRow } from '../documentQueries';
import { notebookRef } from '../notebookRef';
import ImportDropArea from '../library/ImportDropArea';
import type useDocumentDialogs from '../library/useDocumentDialogs';
import type useDocumentImport from '../library/useDocumentImport';
import type useFolderDialogs from '../library/useFolderDialogs';
import type { LibraryPageState } from '../library/useLibraryPage';
import DocumentsOverview from './DocumentsOverview';
import type { OverviewItem } from './overviewItems';
import type { RowContext } from './OverviewRow';
import type { OverviewFilters, Place } from './useOverviewFilters';

/** What "Upload a file" takes: the Office files, PDFs and pictures a chat reads. */
const UPLOAD_ACCEPT = '.docx,.docm,.doc,.xlsx,.xlsm,.xls,.csv,.pptx,.pptm,.ppt,.pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.md';

/** A new regular chat with these files attached and the first shown on the right. */
function startChatWithFiles(files: readonly File[]): void {
    if (!files.length) return;
    parkComposerFiles(files);
    navigate('/app', { state: { page: 'agents' } });
}

export interface DocumentsTabProps {
    p: LibraryPageState;
    f: OverviewFilters;
    place: Place;
    onPlace: (place: Place) => void;
    documents: ReturnType<typeof useDocumentDialogs>;
    folderDialogs: ReturnType<typeof useFolderDialogs>;
    importer: ReturnType<typeof useDocumentImport>;
    spreadsheets: boolean;
    onOpenRow: (row: LibraryRow) => void;
    onOpenId: (id: string) => void;
    onFile: (row: LibraryRow) => void;
    onExport: (row: LibraryRow) => void;
    onTemplate: () => void;
    /** The bar that files the ticked rows, given the rows loaded. */
    filing?: (rows: LibraryRow[]) => ReactNode;
    /** The hidden upload field, so the page's "New" menu can open it too. */
    uploadRef: RefObject<HTMLInputElement | null>;
}

function rowActsOf(documents: DocumentsTabProps['documents'], onFile: DocumentsTabProps['onFile'], onExport: DocumentsTabProps['onExport']): RowContext['acts'] {
    const { acts } = documents;
    return {
        share: acts.share, rename: acts.rename, copy: acts.copy, move: acts.move, file: onFile, exportFile: onExport,
        archive: acts.archive, restore: acts.restore, deleteForGood: acts.deleteForGood,
    };
}

export default function DocumentsTab(props: DocumentsTabProps) {
    const { t } = useTranslation();
    const { p, f, place, documents, folderDialogs, uploadRef } = props;
    const where = { place, folderId: p.f.folderId, archived: p.f.archived };
    const onOpen = (item: OverviewItem) => {
        if (item.source === 'library') props.onOpenRow(item.row);
        else if (item.source === 'text') props.onOpenId(item.hit.docType === 'notebook' ? notebookRef(item.hit.id) : item.hit.id);
    };
    const picked = (e: ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = '';
        startChatWithFiles(files);
    };
    return (
        <ImportDropArea importer={props.importer} onDropFiles={startChatWithFiles}
            dropText={t('documents_overview.drop', 'Drop files to open them in a new chat with Bee')}>
            <input ref={uploadRef} type="file" multiple accept={UPLOAD_ACCEPT} className="hidden" tabIndex={-1} onChange={picked}
                aria-label={t('documents_overview.new.upload', 'Upload a file')} data-testid="overview-upload-input" />
            <DocumentsOverview f={f} where={where} folders={p.folders.data || []} me={p.me.data?.id || null}
                rowActs={rowActsOf(documents, props.onFile, props.onExport)}
                rights={{ me: p.me.data?.id || null, orgAdmin: p.orgAdmin, spreadsheets: props.spreadsheets, archived: p.f.archived }}
                places={{
                    onPlace: (next) => { props.onPlace(next); p.f.setPlace({ archived: false, folderId: undefined }); },
                    onFolder: (id) => { props.onPlace('all'); p.f.setPlace({ archived: false, folderId: id }); },
                    onArchive: () => { props.onPlace('all'); p.f.setArchived(true); },
                    onNewFolder: folderDialogs.newHere,
                    folderActs: { remove: folderDialogs.remove, rename: folderDialogs.rename, newIn: folderDialogs.newIn },
                }}
                onOpen={onOpen} onUpload={() => uploadRef.current?.click()} onTemplate={props.onTemplate}
                selection={{ ids: p.selection, set: p.setSelection }} top={props.filing} />
        </ImportDropArea>
    );
}
