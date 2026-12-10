// A file of a connected folder (Nextcloud, OneDrive) open on the right of Documents, in the same frame as a file of
// Bee Flow: its pages, the line where it is and what Bee may do there, and the one "Edit". Edit takes the file into
// Bee Flow as its working copy (server: core/documents/drives/driveWorkingCopy.mts) and opens the regular chat with it
// beside it, as for a file of Documents. From then on the panel shows the copy with its versions. A folder that may be
// written gets each new version back; in a folder that may only be read the versions stay in Bee Flow.
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { libraryFileDownloadUrl, restoreLibraryFile } from '@/api/libraryFilesApi';
import { downloadDriveFile, useWorkingCopy, workingCopyOf, type DriveConnection, type DriveItem, type WorkingCopy } from '@/api/queries/driveFolders';
import type { SideFileState } from '@/AgentHub/useSideFileState';
import SideFilePanel, { type LibraryFileHooks } from '@/components/chat/sideFile/SideFilePanel';
import { PanelFrame } from '@/components/chat/sideFile/PicturePanel';
import { DriveFileBody } from '@/components/driveFolders/DriveFileViewer';
import { providerName } from '@/components/driveFolders/driveLook';
import { SECONDARY_ACTION } from '@/components/driveFolders/driveUi';
import { driveErrorText } from '@/components/driveFolders/driveProblemText';
import toast from '@/components/shared/Toast';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { askBeeAboutLibraryFile } from './askBee';
import { Toolbar } from './FileViewer';
import { libraryMessages, useLibraryFile } from './libraryFile';

/** The files Bee Flow keeps versions of and Bee changes: Word, Excel, PowerPoint and PDF. */
const EDITABLE = ['.docx', '.xlsx', '.pptx', '.pdf'];
const editableInBeeFlow = (name: string): boolean => EDITABLE.some((e) => name.toLowerCase().endsWith(e));

/** Where the file is and what happens to Bee's changes there. */
function lineOf(t: TranslateFn, connection: DriveConnection, copy: WorkingCopy | null | undefined): string {
    const provider = providerName(t, connection.provider);
    const where = `${provider} · ${connection.label ?? t('documents_drives.mine.locked_name')}`;
    const access = copy?.access ?? connection.access;
    if (access !== 'read_write') return `${where} · ${t('documents_drives.viewer.changes_stay')}`;
    if (copy && !copy.inSync) return `${where} · ${t('documents_drives.viewer.newer_here', { provider })}`;
    return `${where} · ${t('documents_drives.viewer.changes_saved', { provider })}`;
}

/** The working copy with its versions, as a file of Documents shows. */
function CopyPanel({ side, copy, name, toolbar, fullScreen }: { side: SideFileState; copy: WorkingCopy; name: string; toolbar: ReactNode; fullScreen: boolean }) {
    const qc = useQueryClient();
    const id = copy.documentId;
    const view = useLibraryFile(id).data;
    const hooks: LibraryFileHooks = {
        documentId: id,
        downloadUrl: (version) => libraryFileDownloadUrl(id, version),
        ...(view?.canEdit ? {
            restore: async (version: number) => {
                const made = await restoreLibraryFile(id, version);
                // The copy's versions too: the panel reads them from the file, which the copy's own answer does not refresh.
                await Promise.all([
                    qc.invalidateQueries({ queryKey: ['drive-folders', 'working-copy'] }),
                    qc.invalidateQueries({ queryKey: ['studio-documents', 'file', id] }),
                ]);
                return made;
            },
        } : {}),
    };
    return <SideFilePanel state={side} messages={view ? libraryMessages(view, name) : []} conversationId={null} readOnly library={hooks} toolbar={toolbar} fullScreen={fullScreen} />;
}

export interface DriveFileViewProps {
    connection: DriveConnection;
    item: DriveItem;
    /** The panel's state (opened by the folder view for this file). */
    side: SideFileState;
    fullScreen: boolean;
}

export default function DriveFileView({ connection, item, side, fullScreen }: DriveFileViewProps) {
    const { t, locale } = useTranslation();
    const copy = useWorkingCopy(connection.id, item);
    const [busy, setBusy] = useState(false);
    const edit = async () => {
        if (busy) return;
        setBusy(true);
        try {
            const made = copy.data ?? await workingCopyOf(connection.id, item, true);
            if (made) await askBeeAboutLibraryFile(made.documentId, item.name, made.version);
        } catch (err) {
            toast.error(driveErrorText(t, err, connection.provider, locale));
        } finally {
            setBusy(false);
        }
    };
    const editable = editableInBeeFlow(item.name) && !copy.isPending;
    const toolbar = (
        <Toolbar line={lineOf(t, connection, copy.data)} name={item.name} title={t('documents_overview.edit_hint_ask')}
            onEdit={editable ? () => void edit() : null} actions={item.webUrl && (
                <a href={item.webUrl} target="_blank" rel="noopener noreferrer" className={SECONDARY_ACTION}>
                    <ExternalLink size={15} aria-hidden="true" />{t('documents_drives.viewer.open_in', { provider: providerName(t, connection.provider) })}
                </a>
            )} />
    );
    if (copy.data) return <CopyPanel side={side} copy={copy.data} name={item.name} toolbar={toolbar} fullScreen={fullScreen} />;
    return (
        <PanelFrame state={side} name={item.name} versions={[]} shown={null} toolbar={toolbar} fullScreen={fullScreen}
            onDownload={item.canOpen ? () => { downloadDriveFile(connection.id, item).catch((err: unknown) => toast.error(driveErrorText(t, err, connection.provider, locale))); } : null}>
            <DriveFileBody connection={connection} item={item} />
        </PanelFrame>
    );
}
