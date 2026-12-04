// "Connected folders": the folders from OneDrive and Nextcloud a person sees in Bee Flow, the shared locations they
// may still connect, and "Connect a folder". Mounted in Settings, Connections, and in the places column of Documents
// as "Locations" (`variant="places"`: a short heading with a connect button, nothing when nothing is offered; the
// page opens a folder in its own area through `onOpenFolder`; without it the live view opens in place).

import { useState } from 'react';
import { FolderPlus } from 'lucide-react';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_XS } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';
import { useConnectFolder, useConnectionAccess, useDriveOverview, useReauthNeeded, type DriveAccess, type DriveConnection, type DriveOverview, type VisibleLocation } from '@/api/queries/driveFolders';
import { driveErrorText } from './driveProblemText';
import ConnectFolderDialog from './ConnectFolderDialog';
import ConnectionRow from './ConnectionRow';
import PlacesConnectionRow from './PlacesConnectionRow';
import { DisconnectDialog, RenameDialog } from './ConnectionDialogs';
import DriveProblemNote from './DriveProblemNote';
import LiveFolderView from './LiveFolderView';
import { offersFolders, placesOf } from './connectPlaces';
import { accessLabel, ProviderGlyph, providerName } from './driveLook';
import { HINT_TEXT, PRIMARY_ACTION, SECONDARY_ACTION, SECTION_HEADING } from './driveUi';

type Dialog = { kind: 'connect' } | { kind: 'rename' | 'disconnect'; connection: DriveConnection } | null;

/** Shared locations the person may see and has not connected anything from yet. */
function openLocations(overview: DriveOverview): Array<VisibleLocation & { provider: 'onedrive' | 'nextcloud' }> {
    const used = new Set(overview.connections.map((c) => c.locationId).filter(Boolean));
    return (['onedrive', 'nextcloud'] as const).flatMap((provider) => overview.providers[provider].enabled
        ? overview.providers[provider].locations.filter((l) => !used.has(l.id)).map((l) => ({ ...l, provider }))
        : []);
}

function AvailableLocations({ overview }: { overview: DriveOverview }) {
    const { t } = useTranslation();
    const connect = useConnectFolder();
    const [failed, setFailed] = useState<'onedrive' | 'nextcloud' | null>(null);
    const open = openLocations(overview);
    if (!open.length) return null;
    const add = (l: VisibleLocation & { provider: 'onedrive' | 'nextcloud' }) => {
        if (connect.isPending) return;
        setFailed(l.provider);
        connect.mutate({ provider: l.provider, locationId: l.id }, {
            onSuccess: () => toast.success(t('documents_drives.connect.done', { label: l.label })),
        });
    };
    return (
        <div className="mt-4">
            <h4 className="m-0 mb-1 text-[12.5px] font-medium text-[var(--text-secondary)]">{t('documents_drives.mine.available_title')}</h4>
            <ul className="m-0 p-0 list-none">
                {open.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 min-h-12 px-2 py-1.5 border-b border-[var(--border-subtle)] last:border-b-0">
                        <ProviderGlyph provider={l.provider} size={20} />
                        <span className="min-w-0 flex-1 basis-40">
                            <span className="block break-words text-[13.5px] text-[var(--text-primary)]">{l.label}</span>
                            <span className="block text-[12px] leading-snug text-[var(--text-secondary)]">
                                {t('documents_drives.connect.place_location', { provider: providerName(t, l.provider) })} · {accessLabel(t, l.access)}
                            </span>
                        </span>
                        <button type="button" className={SECONDARY_ACTION} disabled={connect.isPending} onClick={() => add(l)} aria-label={t('documents_drives.mine.available_connect', { label: l.label })}>
                            {t('documents_drives.mine.connect_short')}
                        </button>
                    </li>
                ))}
            </ul>
            {connect.isError && failed && <DriveProblemNote error={connect.error} provider={failed} at={connect.submittedAt} />}
        </div>
    );
}

interface ListProps { overview: DriveOverview; onOpen: (c: DriveConnection) => void; setDialog: (d: Dialog) => void; compact?: boolean }

function ConnectionList({ overview, onOpen, setDialog, compact = false }: ListProps) {
    const { t, locale } = useTranslation();
    const reauth = useReauthNeeded();
    const access = useConnectionAccess();
    const setAccess = (c: DriveConnection) => (next: DriveAccess) => access.mutate({ id: c.id, access: next }, {
        onSuccess: () => toast.success(t(next === 'read_write' ? 'documents_drives.access.now_write' : 'documents_drives.access.now_read', { label: c.label ?? '' })),
        onError: (err) => toast.error(driveErrorText(t, err, c.provider, locale)),
    });
    if (!overview.connections.length) {
        return (
            <div className="rounded-lg border border-dashed border-[var(--border-default)] px-4 py-5 text-center">
                <p className="m-0 text-[13.5px] font-medium text-[var(--text-primary)]">{t('documents_drives.mine.empty')}</p>
                <p className={HINT_TEXT}>{t('documents_drives.mine.empty_hint')}</p>
            </div>
        );
    }
    return (
        <ul className="m-0 p-0 list-none" aria-label={t('documents_drives.mine.title')}>
            {overview.connections.map((c) => {
                const Row = compact ? PlacesConnectionRow : ConnectionRow;
                return <Row key={c.id} connection={c} overview={overview} reauth={!!reauth[c.id]} onOpen={() => onOpen(c)}
                    onRename={() => setDialog({ kind: 'rename', connection: c })} onAccess={setAccess(c)} onDisconnect={() => setDialog({ kind: 'disconnect', connection: c })} />;
            })}
        </ul>
    );
}

function Dialogs({ dialog, overview, close }: { dialog: Dialog; overview: DriveOverview; close: () => void }) {
    if (dialog?.kind === 'connect') return <ConnectFolderDialog overview={overview} onClose={close} />;
    if (dialog?.kind === 'rename') return <RenameDialog connection={dialog.connection} onClose={close} />;
    if (dialog?.kind === 'disconnect') return <DisconnectDialog connection={dialog.connection} onClose={close} />;
    return null;
}

export interface ConnectedFoldersProps {
    /** Open a folder somewhere else (the Documents page); without it the live view opens in place. */
    onOpenFolder?: (connection: DriveConnection) => void;
    /** `places`: the Documents places column ("Locations"); `settings` (default): the section in Settings. */
    variant?: 'settings' | 'places';
}

interface PlacesProps { overview: DriveOverview; canConnect: boolean; onOpen: (c: DriveConnection) => void; setDialog: (d: Dialog) => void }

/** "Locations" in the Documents places column: a heading like the column's others, the folders, a connect button. */
function PlacesSection({ overview, canConnect, onOpen, setDialog }: PlacesProps) {
    const { t } = useTranslation();
    return (
        <section aria-labelledby="drive-locations-title" className="flex min-w-0 flex-col gap-0.5" data-testid="connected-folders">
            <div className="flex items-center justify-between pl-2.5">
                <h3 id="drive-locations-title" className={cx('m-0 font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>{t('documents_drives.places.title')}</h3>
                {canConnect && <IconButton icon={FolderPlus} label={t('documents_drives.mine.connect')} onClick={() => setDialog({ kind: 'connect' })} />}
            </div>
            {overview.connections.length
                ? <ConnectionList overview={overview} onOpen={onOpen} setDialog={setDialog} compact />
                : <p className={cx('m-0 pl-2.5 text-[var(--ui-text-muted)]', TEXT_XS)}>{t('documents_drives.mine.empty')}</p>}
            <AvailableLocations overview={overview} />
        </section>
    );
}

export default function ConnectedFolders({ onOpenFolder, variant = 'settings' }: ConnectedFoldersProps) {
    const { t } = useTranslation();
    const overview = useDriveOverview();
    const [dialog, setDialog] = useState<Dialog>(null);
    const [openId, setOpenId] = useState<string | null>(null);
    if (overview.isPending || overview.data === null) return null;
    if (overview.isError) return <DriveProblemNote error={overview.error} provider="onedrive" at={overview.errorUpdatedAt} onRetry={() => void overview.refetch()} />;
    const data = overview.data;
    const opened = openId ? data.connections.find((c) => c.id === openId) : undefined;
    if (opened) return <LiveFolderView key={opened.id} connection={opened} onBack={() => setOpenId(null)} />;
    const canConnect = placesOf(data).length > 0;
    const offered = offersFolders(data);
    const openFolder = (c: DriveConnection) => (onOpenFolder ? onOpenFolder(c) : setOpenId(c.id));
    if (variant === 'places') {
        if (!offered) return null;
        return (
            <>
                <PlacesSection overview={data} canConnect={canConnect} onOpen={openFolder} setDialog={setDialog} />
                <Dialogs dialog={dialog} overview={data} close={() => setDialog(null)} />
            </>
        );
    }
    return (
        <section aria-labelledby="drive-folders-title" data-testid="connected-folders">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-64">
                    <h3 id="drive-folders-title" className={SECTION_HEADING}>{t('documents_drives.mine.title')}</h3>
                    <p className="m-0 mt-1 max-w-[60ch] text-[13px] leading-snug text-[var(--text-secondary)]">{offered ? t('documents_drives.mine.intro') : t('documents_drives.mine.not_offered')}</p>
                </div>
                {canConnect && <button type="button" className={PRIMARY_ACTION} onClick={() => setDialog({ kind: 'connect' })}><FolderPlus size={16} aria-hidden="true" />{t('documents_drives.mine.connect')}</button>}
            </div>
            {offered && (
                <div className="mt-3">
                    <ConnectionList overview={data} onOpen={openFolder} setDialog={setDialog} />
                    <AvailableLocations overview={data} />
                </div>
            )}
            <Dialogs dialog={dialog} overview={data} close={() => setDialog(null)} />
        </section>
    );
}
