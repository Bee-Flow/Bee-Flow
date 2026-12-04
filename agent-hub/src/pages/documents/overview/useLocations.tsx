// The places outside Bee Flow on the Documents tab ("Locations"): the person's connected OneDrive and Nextcloud
// folders (components/driveFolders/ConnectedFolders) in the places column, the same folders in the places menu where
// the column does not fit, and the open one, live, in the page's main area (LiveFolderView). A file of it opens on the
// right in the same frame as a file of Bee Flow (DriveFileView); on a narrow screen over the whole page. Nothing shows
// while the feature is off, while the overview cannot be read, or when the person has no folder and may connect none.
import { useCallback, useState, type ReactNode } from 'react';
import { useDriveOverview, type DriveConnection, type DriveItem } from '@/api/queries/driveFolders';
import useSideFileState from '@/AgentHub/useSideFileState';
import ConnectedFolders from '@/components/driveFolders/ConnectedFolders';
import { offersFolders } from '@/components/driveFolders/connectPlaces';
import LiveFolderView from '@/components/driveFolders/LiveFolderView';
import useTranslation from '@/hooks/useTranslation';
import { useViewport } from '@/hooks/useViewport';
import type { MenuItem } from '@/ui/Menu';
import DriveFileView from './DriveFileView';

export interface Locations {
    /** The places column's "Locations", or undefined when there is nothing to show. */
    slot: ReactNode | undefined;
    /** The connected folders as items of the places menu. */
    menuItems: MenuItem[];
    /** The open folder, live, for the main area; null while the library list shows. */
    view: ReactNode | null;
    /** A file of the open folder is open beside it on a wide screen (the page then gives the folder and the file the room). */
    fileBeside: boolean;
    /** Back to the library list (a place, a folder or the archive was chosen). */
    close: () => void;
}

const noop = () => undefined;

/** The open file of a folder, in the chat's own file panel state (closing the panel closes the file). */
function useOpenDriveFile() {
    const side = useSideFileState(noop);
    const [item, setItem] = useState<DriveItem | null>(null);
    const open = useCallback((next: DriveItem) => { setItem(next); side.open({ name: next.name, version: null }); }, [side]);
    const shut = useCallback(() => { setItem(null); side.close(); }, [side]);
    return { side, item: side.file && item ? item : null, open, shut };
}

function FolderAndFile({ connection, file, wide, onBack }: { connection: DriveConnection; file: ReturnType<typeof useOpenDriveFile>; wide: boolean; onBack: () => void }) {
    const folder = <LiveFolderView key={connection.id} connection={connection} onBack={onBack} onOpenFile={file.open} />;
    if (!file.item) return folder;
    const panel = <DriveFileView key={file.item.ref} connection={connection} item={file.item} side={file.side} fullScreen={!wide} />;
    if (!wide) return <>{folder}<div data-testid="file-viewer-frame">{panel}</div></>;
    return (
        <div className="grid min-w-0 grid-cols-[360px_minmax(0,1fr)] gap-0 border-t border-[var(--ui-border)]" data-testid="drive-with-viewer">
            <div className="min-w-0 overflow-y-auto border-r border-[var(--ui-border)] pr-3 pt-2 lg:max-h-[calc(100dvh-140px)]">{folder}</div>
            <div className="sticky top-0 h-[calc(100dvh-140px)] min-w-0" data-testid="file-viewer-frame">{panel}</div>
        </div>
    );
}

export function useLocations(): Locations {
    const { t } = useTranslation();
    const overview = useDriveOverview();
    const wide = useViewport().isDesktop;
    const [openId, setOpenId] = useState<string | null>(null);
    const file = useOpenDriveFile();
    const data = overview.isError ? null : overview.data;
    const shown = offersFolders(data);
    const connections = shown && data ? data.connections : [];
    // A folder disconnected meanwhile closes by itself.
    const opened = openId ? connections.find((c) => c.id === openId) : undefined;
    const open = (c: DriveConnection) => { file.shut(); setOpenId(c.id); };
    const close = () => { file.shut(); setOpenId(null); };
    return {
        slot: shown ? <ConnectedFolders variant="places" onOpenFolder={open} /> : undefined,
        menuItems: connections.map((c): MenuItem => ({
            id: `location-${c.id}`, label: c.label ?? t('documents_drives.mine.locked_name'), group: t('documents_drives.places.title'),
            checked: opened?.id === c.id, onSelect: () => open(c),
        })),
        view: opened ? <FolderAndFile connection={opened} file={file} wide={wide} onBack={close} /> : null,
        fileBeside: !!(opened && file.item && wide),
        close,
    };
}
