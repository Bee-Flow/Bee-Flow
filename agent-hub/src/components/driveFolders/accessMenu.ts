// Read only, or read and write, as a choice in a connected folder's menu: whether Bee saves the changes it makes to a
// file of the folder back to the folder. Read and write is offered only within the administrator's ceiling.

import type { TranslateFn } from '@/hooks/useTranslation';
import type { DriveAccess, DriveConnection } from '@/api/queries/driveFolders';
import type { MenuItem } from '@/ui/Menu';

export function accessMenuItems(t: TranslateFn, connection: DriveConnection, onAccess: (access: DriveAccess) => void): MenuItem[] {
    const group = t('documents_drives.access.title');
    const choose = (access: DriveAccess) => () => { if (connection.access !== access) onAccess(access); };
    const allowed = connection.maxAccess === 'read_write' && !connection.locked;
    return [
        { id: 'access-read', label: t('documents_drives.access.read'), group, checked: connection.access === 'read', onSelect: choose('read') },
        {
            id: 'access-read-write', label: t('documents_drives.access.read_write'), group, checked: connection.access === 'read_write',
            disabled: !allowed, ...(allowed ? {} : { hint: t('documents_drives.access.not_allowed') }), onSelect: choose('read_write'),
        },
    ];
}
