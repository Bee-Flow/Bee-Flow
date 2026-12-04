// The Documents tab wired to the library: the overview's places in the address (the folder, the archive), each row's
// menu with today's actions and safeguards (useDocumentDialogs), and "Upload a file": the file is kept in Documents
// as it is, in the open folder, and shows in the list at once. Dropping files on the list does the same. A row dragged
// onto a folder in the places column moves there, and a toast says where it went. A file with the name of one already
// in that folder asks whether it is a new version of it.
import type { ChangeEvent, ReactNode, RefObject } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import type { LibraryRow } from '../documentQueries';
import { notebookRef } from '../notebookRef';
import ImportDropArea from '../library/ImportDropArea';
import toast from '@/components/shared/Toast';
import type useDocumentDialogs from '../library/useDocumentDialogs';
import type useFolderDialogs from '../library/useFolderDialogs';
import type { LibraryPageState } from '../library/useLibraryPage';
import DocumentsOverview from './DocumentsOverview';
import { useAddFiles } from './useAddFiles';
import { libraryFileNamed } from './libraryFileNamed';
import { useQueryClient } from '@tanstack/react-query';
import type { OverviewItem } from './overviewItems';
import type { RowContext } from './OverviewRow';
import type { OverviewFilters, Place } from './useOverviewFilters';

/** What "Upload a file" offers: the Word, Excel, PowerPoint and PDF files and the pictures Documents keeps. */
const UPLOAD_ACCEPT = '.docx,.xlsx,.pptx,.pdf,.png,.jpg,.jpeg,.webp,.gif';

export interface DocumentsTabProps {
    p: LibraryPageState;
    f: OverviewFilters;
    place: Place;
    onPlace: (place: Place) => void;
    documents: ReturnType<typeof useDocumentDialogs>;
    folderDialogs: ReturnType<typeof useFolderDialogs>;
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

/** Move one row into a folder ('' for none) and say where it went; a refusal says so too. */
function useMoveTo(p: LibraryPageState) {
    const { t } = useTranslation();
    return (row: LibraryRow, folderId: string) => {
        if ((row.folderId || '') === folderId) return;
        const name = folderId ? (p.folders.data || []).find((x) => x.id === folderId)?.name ?? '' : t('documents.library.root', 'Not in a folder');
        p.actions.bulk.mutate({ rows: [row], patch: { folderId: folderId || null } }, {
            onSuccess: (result) => {
                if (result.failed.length) toast.error(t('documents_overview.move_failed', '"{name}" could not be moved.', { name: row.name }));
                else toast.success(t('documents_overview.moved_to', '"{name}" is now in {folder}.', { name: row.name, folder: name }));
            },
            onError: p.fail,
        });
    };
}

export default function DocumentsTab(props: DocumentsTabProps) {
    const { t } = useTranslation();
    const { p, f, place, documents, folderDialogs, uploadRef } = props;
    const moveTo = useMoveTo(p);
    const where = { place, folderId: p.f.folderId, archived: p.f.archived };
    const qc = useQueryClient();
    const files = useAddFiles({ folderId: p.f.folderId || undefined, sameName: (name) => libraryFileNamed(qc, name, p.f.folderId || '', p.me.data?.id || null) });
    const onOpen = (item: OverviewItem) => {
        if (item.source === 'library') props.onOpenRow(item.row);
        else if (item.source === 'text') props.onOpenId(item.hit.docType === 'notebook' ? notebookRef(item.hit.id) : item.hit.id);
    };
    const onPicked = (e: ChangeEvent<HTMLInputElement>) => {
        const chosen = Array.from(e.target.files ?? []);
        e.target.value = '';
        void files.add(chosen);
    };
    return (
        <ImportDropArea onDropFiles={(dropped) => { void files.add(dropped); }}
            dropText={t('documents_overview.drop_keep', 'Drop files to keep them in Documents')}>
            {files.adding > 0 && (
                <p role="status" className={cx('m-0 px-2 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="overview-adding">
                    {files.adding === 1 ? t('documents_overview.adding_one', 'Adding the file…') : t('documents_overview.adding', 'Adding {count} files…', { count: files.adding })}
                </p>
            )}
            {files.question}
            <input ref={uploadRef} type="file" multiple accept={UPLOAD_ACCEPT} className="hidden" tabIndex={-1} onChange={onPicked}
                aria-label={t('documents_overview.new.upload', 'Upload a file')} data-testid="overview-upload-input" />
            <DocumentsOverview f={f} changed={files.done} where={where} folders={p.folders.data || []} me={p.me.data?.id || null}
                rowActs={rowActsOf(documents, props.onFile, props.onExport)}
                rights={{ me: p.me.data?.id || null, orgAdmin: p.orgAdmin, spreadsheets: props.spreadsheets, archived: p.f.archived }}
                places={{
                    onPlace: (next) => { props.onPlace(next); p.f.setPlace({ archived: false, folderId: undefined }); },
                    onFolder: (id) => { props.onPlace('all'); p.f.setPlace({ archived: false, folderId: id }); },
                    onArchive: () => { props.onPlace('all'); p.f.setArchived(true); },
                    folderActs: { remove: folderDialogs.remove, rename: folderDialogs.rename, newIn: folderDialogs.newIn },
                    moveTo,
                }}
                onOpen={onOpen} onOpenDocument={props.onOpenId} onUpload={() => uploadRef.current?.click()} onTemplate={props.onTemplate}
                selection={{ ids: p.selection, set: p.setSelection }} top={props.filing} />
        </ImportDropArea>
    );
}
