// The places outside Bee Flow on the Documents tab ("Locations"): the person's connected OneDrive and Nextcloud
// folders (components/driveFolders/ConnectedFolders) in the places column, the same folders in the places menu where
// the column does not fit, and the open one, live, in the page's main area (LiveFolderView). Nothing shows while the
// feature is off, while the overview cannot be read, or when the person has no folder and may connect none.
import { useState, type ReactNode } from 'react';
import { useDriveOverview, type DriveConnection } from '@/api/queries/driveFolders';
import ConnectedFolders from '@/components/driveFolders/ConnectedFolders';
import { offersFolders } from '@/components/driveFolders/connectPlaces';
import LiveFolderView from '@/components/driveFolders/LiveFolderView';
import useTranslation from '@/hooks/useTranslation';
import type { MenuItem } from '@/ui/Menu';

export interface Locations {
    /** The places column's "Locations", or undefined when there is nothing to show. */
    slot: ReactNode | undefined;
    /** The connected folders as items of the places menu. */
    menuItems: MenuItem[];
    /** The open folder, live, for the main area; null while the library list shows. */
    view: ReactNode | null;
    /** Back to the library list (a place, a folder or the archive was chosen). */
    close: () => void;
}

export function useLocations(): Locations {
    const { t } = useTranslation();
    const overview = useDriveOverview();
    const [openId, setOpenId] = useState<string | null>(null);
    const data = overview.isError ? null : overview.data;
    const shown = offersFolders(data);
    const connections = shown && data ? data.connections : [];
    // A folder disconnected meanwhile closes by itself.
    const opened = openId ? connections.find((c) => c.id === openId) : undefined;
    const open = (c: DriveConnection) => setOpenId(c.id);
    const close = () => setOpenId(null);
    return {
        slot: shown ? <ConnectedFolders variant="places" onOpenFolder={open} /> : undefined,
        menuItems: connections.map((c): MenuItem => ({
            id: `location-${c.id}`, label: c.label ?? t('documents_drives.mine.locked_name'), group: t('documents_drives.places.title'),
            checked: opened?.id === c.id, onSelect: () => open(c),
        })),
        view: opened ? <LiveFolderView key={opened.id} connection={opened} onBack={close} /> : null,
        close,
    };
}
