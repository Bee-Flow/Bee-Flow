// Choosing a folder from a drive, the way file software does it: one level at a time with a breadcrumb back up, one
// click selects a folder, the arrow (or a double click) opens it to look inside. With nothing selected the folder you
// are in is the choice. A folder that cannot be chosen (end-to-end encrypted, a group folder outside the policy,
// already connected) stays visible with one short line that says why. The filter only knows the folders loaded so
// far, and says so while there are more.

import { useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Lock, Search } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useDriveBrowse, type BrowseParams, type DriveProvider, type PickerFolder, type PickerSource, type VisibleLocation } from '@/api/queries/driveFolders';
import DriveBreadcrumb from './DriveBreadcrumb';
import DriveProblemNote from './DriveProblemNote';
import { BADGE, FolderGlyph } from './driveLook';
import { HINT_TEXT, ICON_ACTION, ROW_BUTTON, SECONDARY_ACTION, TEXT_INPUT } from './driveUi';

/** A level of the trail, or a selected folder: the root (no ref) or a folder of the level above. */
export interface PickedFolder { ref?: string; driveId?: string; name: string; connectable: boolean; locationId?: string }

/** What is chosen when nothing is selected at the root. */
export function rootChoice(rootName: string, rootConnectable: boolean): PickedFolder | null {
    return rootConnectable ? { name: rootName, connectable: true } : null;
}

export interface FolderPickerProps {
    source: PickerSource;
    provider: DriveProvider;
    /** Browse inside this shared location (the person's picker). */
    location?: VisibleLocation | null;
    /** OneDrive: the person's own files, or what is shared with them. */
    view?: 'mine' | 'shared';
    rootName: string;
    /** May the root level itself be chosen? */
    rootConnectable: boolean;
    /** Every shared location the person sees, to name the one an own folder belongs to. */
    locations?: VisibleLocation[];
    /** Provider ids of the folders already connected: shown, not chosen again. */
    connectedIds?: ReadonlySet<string>;
    /** The choice after every click: the selected folder, else the folder you are in when it may be chosen. */
    onChange: (choice: PickedFolder | null) => void;
}

function reasonOf(t: TranslateFn, f: PickerFolder): string | null {
    if (f.encrypted) return t('documents_drives.picker.encrypted');
    if (!f.connectable) return t('documents_drives.picker.shared_only');
    return null;
}

const keyOf = (f: PickerFolder) => `${f.driveId ?? ''}|${f.ref}`;

interface RowProps {
    folder: PickerFolder;
    locations: VisibleLocation[];
    connected: boolean;
    selected: boolean;
    onSelect: () => void;
    onOpen: () => void;
}

/** The one short line under a folder: why it cannot be chosen, that it is connected, or the location it belongs to. */
function lineOf(t: TranslateFn, folder: PickerFolder, connected: boolean, locations: VisibleLocation[]): string | null {
    const reason = reasonOf(t, folder);
    if (reason) return reason;
    if (connected) return t('documents_drives.picker.connected');
    const location = folder.locationId ? locations.find((l) => l.id === folder.locationId) : undefined;
    return location ? t('documents_drives.picker.inside_location', { label: location.label }) : null;
}

function FolderRow({ folder, locations, connected, selected, onSelect, onOpen }: RowProps) {
    const { t } = useTranslation();
    const reason = reasonOf(t, folder);
    const line = lineOf(t, folder, connected, locations);
    const lineId = `why-${keyOf(folder)}`;
    return (
        <li className="flex items-center gap-1">
            <button type="button" className={`${ROW_BUTTON} min-w-0 flex-1 ${selected ? 'bg-[var(--ui-bg-subtle)]' : ''}`} disabled={!!reason || connected}
                aria-pressed={selected} aria-label={folder.name} aria-describedby={line ? lineId : undefined}
                onClick={onSelect} onDoubleClick={reason ? undefined : onOpen}>
                <span className="grid size-9 shrink-0 place-items-center">{reason ? <Lock size={18} className="text-[var(--text-tertiary)]" aria-hidden="true" /> : <FolderGlyph />}</span>
                <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[13.5px] ${reason ? 'text-[var(--text-tertiary)]' : 'text-[var(--text-primary)]'} ${selected ? 'font-semibold' : ''}`} title={folder.name}>{folder.name}</span>
                    {line && <span id={lineId} className="line-clamp-2 break-words text-[12px] leading-snug text-[var(--text-tertiary)]">{line}</span>}
                </span>
                {folder.shared && <span className={BADGE}>{t('documents_drives.picker.group_folder')}</span>}
                {selected && <Check size={16} className="shrink-0 text-[var(--text-primary)]" aria-hidden="true" />}
            </button>
            {!reason && (
                <button type="button" className={ICON_ACTION} onClick={onOpen} aria-label={t('documents_drives.picker.open', { name: folder.name })} title={t('documents_drives.picker.open', { name: folder.name })}>
                    <ChevronRight size={18} aria-hidden="true" />
                </button>
            )}
        </li>
    );
}

function paramsOf(props: FolderPickerProps, level: PickedFolder, isRoot: boolean): BrowseParams {
    return {
        provider: props.provider,
        location: props.location?.id,
        parent: level.ref,
        drive: level.driveId,
        view: isRoot && props.view === 'shared' ? 'shared' : undefined,
    };
}

interface EmptyProps { filter: string; loaded: number; more: boolean; sharedRoot: boolean }

function EmptyLevel({ filter, loaded, more, sharedRoot }: EmptyProps) {
    const { t } = useTranslation();
    const q = filter.trim();
    let text = t(sharedRoot ? 'documents_drives.picker.empty_shared' : 'documents_drives.picker.empty');
    if (q) text = more ? t('documents_drives.picker.no_match_partial', { q, count: loaded }) : t('documents_drives.picker.no_match', { q });
    return <p className="m-0 px-2 py-6 text-center text-[13px] text-[var(--text-secondary)]">{text}</p>;
}

export default function FolderPicker(props: FolderPickerProps) {
    const { t } = useTranslation();
    const [trail, setTrail] = useState<PickedFolder[]>([{ name: props.rootName, connectable: props.rootConnectable }]);
    const [filter, setFilter] = useState('');
    const [selected, setSelected] = useState<string | null>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const level = trail[trail.length - 1];
    const browse = useDriveBrowse(props.source, paramsOf(props, level, trail.length === 1));
    const folders = useMemo(() => (browse.data?.pages ?? []).flatMap((p) => p.folders), [browse.data]);
    const levelDrive = browse.data?.pages[0]?.folder.driveId;
    const q = filter.trim().toLowerCase();
    const shown = useMemo(() => (q ? folders.filter((f) => f.name.toLowerCase().includes(q)) : folders), [folders, q]);
    const connected = (f: PickerFolder) => !!f.providerId && !!props.connectedIds?.has(f.providerId);
    // A folder already connected is not chosen again, also not as the folder you are in after opening it.
    const asPicked = (f: PickerFolder): PickedFolder => ({ ref: f.ref, driveId: f.driveId ?? levelDrive, name: f.name, connectable: f.connectable && !f.encrypted && !connected(f), locationId: f.locationId });

    const go = (next: PickedFolder[]) => {
        setTrail(next);
        setFilter('');
        setSelected(null);
        const here = next[next.length - 1];
        props.onChange(here.connectable ? here : null);
        // The row that was clicked is gone with its level: keep the keyboard in the list.
        listRef.current?.focus();
    };
    const select = (f: PickerFolder) => {
        const key = keyOf(f);
        const again = selected === key;
        setSelected(again ? null : key);
        props.onChange(again ? (level.connectable ? level : null) : asPicked(f));
    };

    return (
        <div className="flex min-h-0 flex-col gap-2">
            <DriveBreadcrumb trail={trail.map((l, i) => ({ key: `${i}:${l.ref ?? ''}`, label: l.name }))} label={t('documents_drives.picker.breadcrumb')} onGo={(i) => go(trail.slice(0, i + 1))} />
            <label className="relative block">
                <span className="sr-only">{t('documents_drives.picker.filter')}</span>
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" aria-hidden="true" />
                <input type="search" className={`${TEXT_INPUT} pl-9`} value={filter} placeholder={t('documents_drives.picker.filter')} onChange={(e) => setFilter(e.target.value)} />
            </label>
            <div ref={listRef} tabIndex={-1} aria-label={level.name} className="min-h-[12rem] max-h-[min(22rem,50vh)] overflow-y-auto rounded-lg border border-[var(--border-default)] p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">
                {browse.isPending && <p role="status" className="m-0 px-2 py-6 text-center text-[13px] text-[var(--text-secondary)]">{t('documents_drives.picker.loading')}</p>}
                {browse.isError && !folders.length && <div className="p-1"><DriveProblemNote error={browse.error} provider={props.provider} at={browse.errorUpdatedAt} onRetry={() => void browse.refetch()} /></div>}
                {browse.isSuccess && !shown.length && <EmptyLevel filter={filter} loaded={folders.length} more={browse.hasNextPage} sharedRoot={trail.length === 1 && props.view === 'shared'} />}
                {shown.length > 0 && (
                    <ul className="m-0 p-0 list-none" aria-label={t('documents_drives.loc.folder')}>
                        {shown.map((f) => (
                            <FolderRow key={keyOf(f)} folder={f} locations={props.locations ?? []} connected={connected(f)} selected={selected === keyOf(f)}
                                onSelect={() => select(f)} onOpen={() => go([...trail, asPicked(f)])} />
                        ))}
                    </ul>
                )}
                {browse.isFetchNextPageError && <div className="p-1"><DriveProblemNote error={browse.error} provider={props.provider} at={browse.errorUpdatedAt} onRetry={() => void browse.fetchNextPage()} /></div>}
                {browse.hasNextPage && !browse.isFetchNextPageError && (
                    <div className="p-1">
                        <button type="button" className={`${SECONDARY_ACTION} w-full`} disabled={browse.isFetchingNextPage} onClick={() => void browse.fetchNextPage()}>{t('documents_drives.load_more')}</button>
                    </div>
                )}
            </div>
            <p className={`${HINT_TEXT} mt-0`}>{t('documents_drives.picker.hint')}</p>
        </div>
    );
}
