// One connected folder in the Documents places column: one line like the column's other places (the provider mark and
// its name), where it is, whether it can be used and its access as the tooltip, rename and disconnect in its menu.

import { Pencil, Unlink } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import { Menu } from '@/ui/Menu';
import type { DriveConnection, DriveOverview } from '@/api/queries/driveFolders';
import { stateOf, whereText } from './ConnectionRow';
import { accessLabel, ProviderGlyph } from './driveLook';

interface Props {
    connection: DriveConnection;
    overview: DriveOverview;
    reauth: boolean;
    onOpen: () => void;
    onRename: () => void;
    onDisconnect: () => void;
}

export default function PlacesConnectionRow({ connection, overview, reauth, onOpen, onRename, onDisconnect }: Props) {
    const { t } = useTranslation();
    const state = stateOf(connection, reauth);
    const label = connection.label ?? t('documents_drives.mine.locked_name');
    const openable = state === 'ok' || state === 'reauth' || (state === 'locked' && connection.provider === 'onedrive');
    const facts = [whereText(t, connection, overview), t(`documents_drives.mine.state.${state}`), accessLabel(t, connection.access)].join(' · ');
    return (
        <li className="group flex min-w-0 items-center gap-0.5" data-state={state}>
            <button type="button" disabled={!openable} onClick={onOpen} title={facts} aria-label={t('documents_drives.mine.open', { label })}
                className={cx('flex h-[34px] min-w-0 flex-1 items-center gap-2 rounded-[var(--ui-radius-md)] px-2.5 text-left text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] disabled:cursor-default disabled:text-[var(--ui-text-muted)] disabled:hover:bg-transparent pointer-coarse:h-11', TEXT_MD, FOCUS_RING)}>
                <span className="grid size-[15px] shrink-0 place-items-center"><ProviderGlyph provider={connection.provider} size={15} /></span>
                <span className="min-w-0 flex-1 truncate">{label}</span>
            </button>
            <Menu label={t('documents_drives.places.more', { label })} items={[
                { id: 'rename', label: t('documents_drives.mine.rename_title'), icon: Pencil, onSelect: onRename, disabled: connection.locked },
                { id: 'disconnect', label: t('documents_drives.mine.disconnect_confirm'), icon: Unlink, onSelect: onDisconnect, danger: true },
            ]} />
        </li>
    );
}
