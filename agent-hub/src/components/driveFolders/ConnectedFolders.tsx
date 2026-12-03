// "Connected folders": the folders from OneDrive and Nextcloud a person sees in Bee Flow, the shared locations they
// may still connect, and "Connect a folder". Mounted in Settings, Connections today, and meant for the Documents page
// under "Locations" (pass `onOpenFolder` to open a folder there; without it the live view opens in place).

import { useState } from 'react';
import { FolderPlus } from 'lucide-react';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { useConnectFolder, useDriveOverview, useReauthNeeded, type DriveConnection, type DriveOverview, type VisibleLocation } from '@/api/queries/driveFolders';
import ConnectFolderDialog from './ConnectFolderDialog';
import ConnectionRow from './ConnectionRow';
import { DisconnectDialog, RenameDialog } from './ConnectionDialogs';
import DriveProblemNote from './DriveProblemNote';
import LiveFolderView from './LiveFolderView';
import { placesOf } from './connectPlaces';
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
    const open = openLocations(overview);
    if (!open.length) return null;
    const add = async (l: VisibleLocation & { provider: 'onedrive' | 'nextcloud' }) => {
        try {
            await connect.mutateAsync({ provider: l.provider, locationId: l.id });
            toast.success(t('documents_drives.connect.done', { label: l.label }));
        } catch (err) { toast.error(err instanceof Error ? err.message : undefined); }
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
                        <button type="button" className={SECONDARY_ACTION} disabled={connect.isPending} onClick={() => void add(l)} aria-label={t('documents_drives.mine.available_connect', { label: l.label })}>
                            {t('documents_drives.mine.connect_short')}
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

interface ListProps { overview: DriveOverview; onOpen: (c: DriveConnection) => void; setDialog: (d: Dialog) => void }

function ConnectionList({ overview, onOpen, setDialog }: ListProps) {
    const { t } = useTranslation();
    const reauth = useReauthNeeded();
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
            {overview.connections.map((c) => (
                <ConnectionRow key={c.id} connection={c} overview={overview} reauth={!!reauth[c.id]} onOpen={() => onOpen(c)}
                    onRename={() => setDialog({ kind: 'rename', connection: c })} onDisconnect={() => setDialog({ kind: 'disconnect', connection: c })} />
            ))}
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
}

export default function ConnectedFolders({ onOpenFolder }: ConnectedFoldersProps) {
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
    const offered = canConnect || data.connections.length > 0;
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
                    <ConnectionList overview={data} onOpen={(c) => (onOpenFolder ? onOpenFolder(c) : setOpenId(c.id))} setDialog={setDialog} />
                    <AvailableLocations overview={data} />
                </div>
            )}
            <Dialogs dialog={dialog} overview={data} close={() => setDialog(null)} />
        </section>
    );
}
