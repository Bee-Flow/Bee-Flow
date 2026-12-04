// One connected folder in the person's list: the provider mark, its name in Bee Flow, where it is in plain words,
// whether it can be used now (and why not), its access (changed in the access menu), and rename / disconnect.

import { Pencil, Unlink } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { DriveAccess, DriveConnection, DriveOverview } from '@/api/queries/driveFolders';
import { Menu } from '@/ui/Menu';
import { accessMenuItems } from './accessMenu';
import { accessLabel, BADGE, ProviderGlyph, providerName } from './driveLook';
import { ICON_ACTION } from './driveUi';

/** Where the folder is, without a path (members are never sent one). */
export function whereText(t: TranslateFn, conn: DriveConnection, overview: DriveOverview): string {
    const provider = providerName(t, conn.provider);
    if (conn.kind === 'own') return t('documents_drives.mine.where_own', { provider });
    const location = overview.providers[conn.provider]?.locations.find((l) => l.id === conn.locationId);
    return location ? t('documents_drives.mine.where_location', { label: location.label }) : t('documents_drives.mine.where_location_unknown');
}

/** The state of a connection: usable, or the one reason it is not. */
export function stateOf(conn: DriveConnection, reauth: boolean): 'ok' | 'locked' | 'reauth' | DriveConnection['status'] {
    if (conn.locked) return 'locked';
    if (conn.status !== 'ok') return conn.status;
    return reauth ? 'reauth' : 'ok';
}

/** A connected folder's row, in Settings and in the Documents places column (PlacesConnectionRow). */
export interface ConnectionRowProps {
    connection: DriveConnection;
    overview: DriveOverview;
    reauth: boolean;
    onOpen: () => void;
    onRename: () => void;
    onAccess: (access: DriveAccess) => void;
    onDisconnect: () => void;
}

export default function ConnectionRow({ connection, overview, reauth, onOpen, onRename, onAccess, onDisconnect }: ConnectionRowProps) {
    const { t } = useTranslation();
    const state = stateOf(connection, reauth);
    const label = connection.label ?? t('documents_drives.mine.locked_name');
    const openable = state === 'ok' || state === 'reauth' || (state === 'locked' && connection.provider === 'onedrive');
    return (
        <li className="flex items-center gap-2 border-b border-[var(--border-subtle)] last:border-b-0 py-1" data-state={state}>
            <button type="button" disabled={!openable} onClick={onOpen} aria-label={t('documents_drives.mine.open', { label })}
                className="flex min-w-0 flex-1 items-center gap-3 min-h-14 rounded-lg px-2 text-left hover:bg-[var(--ui-bg-subtle)] disabled:cursor-default disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">
                <span className="grid size-9 shrink-0 place-items-center"><ProviderGlyph provider={connection.provider} size={20} /></span>
                <span className="min-w-0 flex-1 py-1.5">
                    <span className="line-clamp-2 break-words text-[13.5px] font-medium text-[var(--text-primary)]">{label}</span>
                    <span className="block text-[12px] leading-snug text-[var(--text-secondary)]">
                        {whereText(t, connection, overview)} · {t(`documents_drives.mine.state.${state}`)}
                        <span className="sm:hidden"> · {accessLabel(t, connection.access)}</span>
                    </span>
                </span>
                <span className="hidden shrink-0 sm:block"><span className={BADGE}>{accessLabel(t, connection.access)}</span></span>
            </button>
            <Menu label={t('documents_drives.access.menu', { label })} items={accessMenuItems(t, connection, onAccess)} />
            <button type="button" className={ICON_ACTION} disabled={connection.locked} onClick={onRename} aria-label={t('documents_drives.mine.rename', { label })} title={t('documents_drives.mine.rename_title')}>
                <Pencil size={16} aria-hidden="true" />
            </button>
            <button type="button" className={ICON_ACTION} onClick={onDisconnect} aria-label={t('documents_drives.mine.disconnect', { label })} title={t('documents_drives.mine.disconnect_confirm')}>
                <Unlink size={16} aria-hidden="true" />
            </button>
        </li>
    );
}
