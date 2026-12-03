// A connected folder, live from the drive: one level at a time with a breadcrumb, subfolders and files as the rows of
// the Documents list, "Load more" for a long level, and the file viewer for a file. Nothing is stored: every level is
// asked of the drive with the person's own account when it is shown.
//
// Keyboard: Tab reaches the rows; ArrowUp/ArrowDown move between rows, Home/End jump, Enter opens.

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { driveProblemOf, useDriveItems, useNoteReauth, type DriveConnection, type DriveItem } from '@/api/queries/driveFolders';
import DriveBreadcrumb from './DriveBreadcrumb';
import DriveFileViewer from './DriveFileViewer';
import DriveProblemNote from './DriveProblemNote';
import LiveFolderRow, { ROW_GRID } from './LiveFolderRow';
import { accessLabel, BADGE, ProviderGlyph, providerName } from './driveLook';
import { HINT_TEXT, QUIET_ACTION, SECONDARY_ACTION } from './driveUi';

interface Level { ref?: string; name: string }

const MOVE_KEYS = ['ArrowDown', 'ArrowUp', 'Home', 'End'];

/** Arrow keys between the row buttons of the list (bound on each row button). */
function moveFocus(event: KeyboardEvent<HTMLButtonElement>) {
    const pressed = event.key;
    const list = event.currentTarget.closest('ul');
    if (!MOVE_KEYS.includes(pressed) || !list) return;
    const rows = Array.from(list.querySelectorAll<HTMLButtonElement>('button[data-drive-row]:not(:disabled)'));
    event.preventDefault();
    const at = rows.indexOf(event.currentTarget);
    let next = Math.min(rows.length - 1, Math.max(0, at + (pressed === 'ArrowDown' ? 1 : -1)));
    if (pressed === 'Home') next = 0;
    if (pressed === 'End') next = rows.length - 1;
    rows[next]?.focus();
}

/** A listing that says the person must sign in again is remembered for the row in the overview. */
function useReauthNote(connectionId: string, error: unknown, ok: boolean) {
    const note = useNoteReauth();
    useEffect(() => {
        if (ok) { note(connectionId, false); return; }
        const p = error ? driveProblemOf(error) : null;
        if (p?.code === 'drive_not_connected' && p.reason === 'needs_reauth') note(connectionId, true);
    }, [connectionId, error, ok, note]);
}

function ColumnHeads() {
    const { t } = useTranslation();
    return (
        <div className={`${ROW_GRID} hidden px-2 pb-1 text-[12px] font-medium text-[var(--text-tertiary)] border-b border-[var(--border-subtle)] @xl:grid`} aria-hidden="true">
            <span className="pl-12">{t('documents_drives.live.col_name')}</span>
            <span>{t('documents_drives.live.col_type')}</span>
            <span>{t('documents_drives.live.col_size')}</span>
            <span>{t('documents_drives.live.col_changed')}</span>
        </div>
    );
}

const STATE_LINE = 'm-0 py-8 text-center text-[13px] text-[var(--text-secondary)]';

interface BodyProps {
    connection: DriveConnection;
    items: ReturnType<typeof useDriveItems>;
    rows: DriveItem[];
    levelName: string;
    onOpen: (item: DriveItem) => void;
}

function LevelBody({ connection, items, rows, levelName, onOpen }: BodyProps) {
    const { t } = useTranslation();
    const provider = providerName(t, connection.provider);
    if (items.isPending) return <p role="status" className={STATE_LINE}>{t('documents_drives.live.loading')}</p>;
    if (!rows.length) {
        return items.isError
            ? <DriveProblemNote error={items.error} provider={connection.provider} at={items.errorUpdatedAt} onRetry={() => void items.refetch()} />
            : <p className={STATE_LINE}>{t('documents_drives.live.empty', { provider })}</p>;
    }
    return (
        <>
            <div>
                <ColumnHeads />
                <ul className="m-0 mt-1 p-0 list-none" aria-label={levelName}>
                    {rows.map((item) => <LiveFolderRow key={item.ref} item={item} onOpen={onOpen} onKeyDown={moveFocus} />)}
                </ul>
            </div>
            {items.isError && <DriveProblemNote error={items.error} provider={connection.provider} at={items.errorUpdatedAt} onRetry={() => void items.fetchNextPage()} />}
            {items.hasNextPage && !items.isError && (
                <div><button type="button" className={SECONDARY_ACTION} disabled={items.isFetchingNextPage} onClick={() => void items.fetchNextPage()}>{t('documents_drives.load_more')}</button></div>
            )}
            <p className={HINT_TEXT}>{t('documents_drives.live.types_note', { provider })}</p>
        </>
    );
}

interface Props {
    connection: DriveConnection;
    onBack?: () => void;
    backLabel?: string;
}

export default function LiveFolderView({ connection, onBack, backLabel }: Props) {
    const { t } = useTranslation();
    const rootName = connection.label ?? t('documents_drives.mine.locked_name');
    const [trail, setTrail] = useState<Level[]>([{ name: rootName }]);
    const [open, setOpen] = useState<DriveItem | null>(null);
    const level = trail[trail.length - 1];
    const items = useDriveItems(connection.id, level.ref);
    const rows = useMemo(() => (items.data?.pages ?? []).flatMap((p) => p.items), [items.data]);
    useReauthNote(connection.id, items.error, items.isSuccess && !items.isError);

    const onOpen = (item: DriveItem) => (item.type === 'folder' ? setTrail([...trail, { ref: item.ref, name: item.name }]) : setOpen(item));
    return (
        <section className="@container flex min-w-0 flex-col gap-3" aria-label={rootName} data-testid="drive-live-view">
            {onBack && (
                <div><button type="button" className={QUIET_ACTION} onClick={onBack}><ArrowLeft size={15} aria-hidden="true" />{backLabel ?? t('documents_drives.live.back')}</button></div>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <ProviderGlyph provider={connection.provider} size={20} />
                <DriveBreadcrumb trail={trail.map((l, i) => ({ key: `${i}:${l.ref ?? ''}`, label: l.name }))} label={t('documents_drives.picker.breadcrumb')} onGo={(i) => setTrail(trail.slice(0, i + 1))} />
                <span className="ml-auto flex items-center gap-2 text-[12.5px] text-[var(--text-secondary)]">
                    {t('documents_drives.live.status', { provider: providerName(t, connection.provider) })}
                    <span className={BADGE}>{accessLabel(t, connection.access)}</span>
                </span>
            </div>
            <LevelBody connection={connection} items={items} rows={rows} levelName={level.name} onOpen={onOpen} />
            {open && <DriveFileViewer connection={connection} item={open} onClose={() => setOpen(null)} />}
        </section>
    );
}
