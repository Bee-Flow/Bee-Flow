// One row of a live folder: the file-type mark (or a folder), the name, and Type, Size and Changed as columns when
// there is room, or as one line under the name when there is not. The whole row is one button: a folder opens its
// level, a file opens the viewer.

import type { KeyboardEvent } from 'react';
import { Lock, Pin, PinOff } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { DriveItem } from '@/api/queries/driveFolders';
import { familyOf, FileTypeGlyph, FolderGlyph, formatChanged, formatSize, typeLabel } from './driveLook';

/** The grid of the header and the rows (container width from 36rem: four columns). */
export const ROW_GRID = 'grid grid-cols-[minmax(0,1fr)] @xl:grid-cols-[minmax(0,1fr)_7.5rem_5.5rem_8.5rem] items-center gap-x-3';

const ROW = `${ROW_GRID} w-full min-h-[3.25rem] pointer-coarse:min-h-14 px-2 py-1.5 rounded-lg text-left hover:bg-[var(--ui-bg-subtle)] disabled:hover:bg-transparent disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]`;

function blockedReason(item: DriveItem, t: ReturnType<typeof useTranslation>['t']): string | null {
    if (item.encrypted) return t('documents_drives.live.encrypted_row');
    if (item.restricted) return t('documents_drives.live.restricted_row');
    return null;
}

interface RowProps {
    item: DriveItem;
    onOpen: (item: DriveItem) => void;
    onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
    pinned?: boolean;
    onPin?: (ref: string) => void;
}

export default function LiveFolderRow({ item, onOpen, onKeyDown, pinned = false, onPin }: RowProps) {
    const { t, locale } = useTranslation();
    const folder = item.type === 'folder';
    const reason = blockedReason(item, t);
    const type = typeLabel(t, item);
    const size = formatSize(item.size, locale);
    const changed = formatChanged(t, item.modifiedAt, locale);
    const meta = [type, size, changed].filter(Boolean).join(' · ');
    const name = folder ? t('documents_drives.live.open_folder', { name: item.name }) : t('documents_drives.live.open_file', { name: item.name });
    const pinLabel = pinned ? t('sidebar.unpin') : t('sidebar.pin_to_top');
    const canPin = folder && !reason && onPin;
    return (
        <li className={onPin ? 'grid grid-cols-[minmax(0,1fr)_2rem] items-center gap-1' : undefined}>
            <button type="button" className={ROW} disabled={!!reason} onClick={() => onOpen(item)} onKeyDown={onKeyDown} aria-label={reason ? `${item.name}, ${reason}` : name} data-drive-row>
                <span className="flex min-w-0 items-center gap-3">
                    <span className="grid size-9 shrink-0 place-items-center">
                        {reason ? <Lock size={18} className="text-[var(--text-tertiary)]" aria-hidden="true" /> : (folder ? <FolderGlyph /> : <FileTypeGlyph family={familyOf(item)} />)}
                    </span>
                    <span className="min-w-0 flex-1">
                        <span className={`line-clamp-2 break-words @xl:line-clamp-1 @xl:break-all text-[13.5px] ${reason ? 'text-[var(--text-tertiary)]' : 'text-[var(--text-primary)]'}`} title={item.name}>{item.name}</span>
                        <span className="block truncate text-[12px] text-[var(--text-tertiary)] @xl:hidden">{reason ?? meta}</span>
                        {reason && <span className="hidden truncate text-[12px] text-[var(--text-tertiary)] @xl:block">{reason}</span>}
                    </span>
                </span>
                <span className="hidden truncate text-[13px] text-[var(--text-secondary)] @xl:block">{type}</span>
                <span className="hidden truncate text-[13px] text-[var(--text-secondary)] tabular-nums @xl:block">{size}</span>
                <span className="hidden truncate text-[13px] text-[var(--text-secondary)] @xl:block">{changed}</span>
            </button>
            {canPin && (
                <button type="button" className="grid size-8 place-items-center rounded text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)]"
                    aria-label={`${pinLabel} · ${item.name}`} title={pinLabel} onClick={() => onPin(item.ref)}>
                    {pinned ? <PinOff size={16} aria-hidden="true" /> : <Pin size={16} aria-hidden="true" />}
                </button>
            )}
        </li>
    );
}
