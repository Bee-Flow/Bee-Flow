// A connected folder, live from the drive: one level at a time with a breadcrumb, subfolders and files as the rows of
// the Documents list, "Load more" for a long level, and the file viewer for a file. Nothing is stored: every level is
// asked of the drive with the person's own account when it is shown.
//
// Keyboard: Tab reaches the rows; ArrowUp/ArrowDown move between rows, Home/End jump, Enter opens.

import { useMemo, useState, type KeyboardEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import scopedStorage from '@/utils/scopedStorage';
import type { OpenPdf } from '@/components/shared/pdf/usePdfDocument';
import { useDriveItems, type DriveConnection, type DriveItem } from '@/api/queries/driveFolders';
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

function ColumnHeads({ pinnable }: { pinnable: boolean }) {
    const { t } = useTranslation();
    return (
        <div className={`${ROW_GRID} ${pinnable ? 'mr-9' : ''} hidden px-2 pb-1 text-[12px] font-medium text-[var(--text-tertiary)] border-b border-[var(--border-subtle)] @xl:grid`} aria-hidden="true">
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
    /** The top of the connected folder (a missing folder there has moved or gone). */
    atRoot: boolean;
    onOpen: (item: DriveItem) => void;
    pins: ReadonlySet<string>;
    onPin?: (ref: string) => void;
}

function LevelBody({ connection, items, rows, levelName, atRoot, onOpen, pins, onPin }: BodyProps) {
    const { t } = useTranslation();
    const provider = providerName(t, connection.provider);
    if (items.isPending) return <p role="status" className={STATE_LINE}>{t('documents_drives.live.loading')}</p>;
    if (!rows.length) {
        return items.isError
            ? <DriveProblemNote error={items.error} provider={connection.provider} at={items.errorUpdatedAt} place={atRoot ? 'root' : 'other'} onRetry={() => void items.refetch()} />
            : <p className={STATE_LINE}>{t('documents_drives.live.empty', { provider })}</p>;
    }
    return (
        <>
            <div>
                <ColumnHeads pinnable={!!onPin} />
                <ul className="m-0 mt-1 p-0 list-none" aria-label={levelName}>
                    {rows.map((item) => <LiveFolderRow key={item.ref} item={item} onOpen={onOpen} onKeyDown={moveFocus}
                        pinned={pins.has(item.ref)} onPin={onPin} />)}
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
    /** The PDF engine of the file viewer (tests pass a stand-in). */
    openPdf?: OpenPdf;
    /** Open a file somewhere else (Documents: on the right); without it the file viewer opens over the page. */
    onOpenFile?: (item: DriveItem) => void;
}

function useFolderOrder(connection: DriveConnection, pages: ReturnType<typeof useDriveItems>['data']) {
    const { locale } = useTranslation();
    const enabled = connection.provider === 'onedrive';
    const storageKey = `oneDrivePinned:${connection.id}`;
    const [sort, setSort] = useState('name');
    const [pins, setPins] = useState(() => {
        const saved = enabled ? scopedStorage.getJSON(storageKey) : null;
        return new Set<string>(Array.isArray(saved) ? saved.filter((ref) => typeof ref === 'string') : []);
    });
    const rows = useMemo(() => {
        const loaded = (pages?.pages ?? []).flatMap((p) => p.items);
        if (!enabled) return loaded;
        const names = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
        return loaded.sort((a, b) => Number(pins.has(b.ref)) - Number(pins.has(a.ref))
            || (sort === 'updated' ? (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? '') : 0)
            || names.compare(a.name, b.name));
    }, [pages, enabled, locale, pins, sort]);
    const togglePin = (ref: string) => {
        const next = new Set(pins);
        if (!next.delete(ref)) next.add(ref);
        setPins(next);
        scopedStorage.setJSON(storageKey, [...next]);
    };
    return { rows, sort, setSort, pins, onPin: enabled ? togglePin : undefined };
}

export default function LiveFolderView({ connection, onBack, backLabel, openPdf, onOpenFile }: Props) {
    const { t } = useTranslation();
    const rootName = connection.label ?? t('documents_drives.mine.locked_name');
    const [trail, setTrail] = useState<Level[]>([{ name: rootName }]);
    const [open, setOpen] = useState<DriveItem | null>(null);
    const level = trail[trail.length - 1];
    const items = useDriveItems(connection.id, level.ref);
    const { rows, sort, setSort, pins, onPin } = useFolderOrder(connection, items.data);

    const onOpen = (item: DriveItem) => {
        if (item.type === 'folder') setTrail([...trail, { ref: item.ref, name: item.name }]);
        else if (onOpenFile) onOpenFile(item);
        else setOpen(item);
    };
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
            {onPin && rows.length > 1 && (
                <label className="flex items-center gap-2 self-end text-sm text-[var(--ui-text-muted)]">
                    {t('documents_overview.sort.title')}
                    <select className="rounded border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-2 py-1 text-[var(--ui-text)]"
                        value={sort} onChange={(event) => setSort(event.currentTarget.value)}>
                        <option value="name">{t('documents_overview.sort.name')}</option>
                        <option value="updated">{t('documents_overview.sort.updated')}</option>
                    </select>
                </label>
            )}
            <LevelBody connection={connection} items={items} rows={rows} levelName={level.name} atRoot={trail.length === 1} onOpen={onOpen} pins={pins} onPin={onPin} />
            {open && <DriveFileViewer connection={connection} item={open} onClose={() => setOpen(null)} openPdf={openPdf} />}
        </section>
    );
}
