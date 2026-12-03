// Choosing a folder from a drive, one level at a time: a breadcrumb back up, a search within the level, folders only
// (as many as the person's own account reaches), and "Choose this folder" for the level you are in. A folder that
// cannot be connected (end-to-end encrypted, or a group folder outside the policy) stays visible with the reason.

import { useMemo, useState } from 'react';
import { Lock, Search } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { useDriveBrowse, type BrowseParams, type DriveProvider, type PickerFolder, type PickerSource, type VisibleLocation } from '@/api/queries/driveFolders';
import DriveBreadcrumb from './DriveBreadcrumb';
import DriveProblemNote from './DriveProblemNote';
import { BADGE, FolderGlyph } from './driveLook';
import { HINT_TEXT, PRIMARY_ACTION, ROW_BUTTON, SECONDARY_ACTION, TEXT_INPUT } from './driveUi';

/** A level of the trail: the root (no ref) or a folder opened from the level above. */
interface Level { ref?: string; driveId?: string; name: string; connectable: boolean; locationId?: string }

/** What the picker hands back: the chosen folder. */
export type PickedFolder = Level;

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
    chooseLabel?: string;
    /** Inside a dialog that has its own primary action, the choose button is a secondary one. */
    quietChoose?: boolean;
    onChoose: (folder: PickedFolder) => void;
}

function reasonOf(t: TranslateFn, f: PickerFolder): string | null {
    if (f.encrypted) return t('documents_drives.picker.encrypted');
    if (!f.connectable) return t('documents_drives.picker.shared_only');
    return null;
}

function FolderRow({ folder, locations, onOpen }: { folder: PickerFolder; locations: VisibleLocation[]; onOpen: () => void }) {
    const { t } = useTranslation();
    const reason = reasonOf(t, folder);
    const location = folder.locationId ? locations.find((l) => l.id === folder.locationId) : undefined;
    return (
        <li>
            <button type="button" className={ROW_BUTTON} disabled={!!reason} onClick={onOpen}
                aria-label={t('documents_drives.picker.open', { name: folder.name })} aria-describedby={reason ? `why-${folder.ref}` : undefined}>
                <span className="grid size-9 shrink-0 place-items-center">{reason ? <Lock size={18} className="text-[var(--text-tertiary)]" aria-hidden="true" /> : <FolderGlyph />}</span>
                <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[13.5px] ${reason ? 'text-[var(--text-tertiary)]' : 'text-[var(--text-primary)]'}`} title={folder.name}>{folder.name}</span>
                    {reason && <span id={`why-${folder.ref}`} className="block truncate text-[12px] text-[var(--text-tertiary)]">{reason}</span>}
                </span>
                {folder.shared && <span className={BADGE}>{t('documents_drives.picker.group_folder')}</span>}
                {location && <span className={`${BADGE} max-w-[45%] truncate`}>{t('documents_drives.picker.inside_location', { label: location.label })}</span>}
            </button>
        </li>
    );
}

function paramsOf(props: FolderPickerProps, level: Level, isRoot: boolean): BrowseParams {
    return {
        provider: props.provider,
        location: props.location?.id,
        parent: level.ref,
        drive: level.driveId,
        view: isRoot && props.view === 'shared' ? 'shared' : undefined,
    };
}

function LevelList({ folders, filter, locations, onOpen }: { folders: PickerFolder[]; filter: string; locations: VisibleLocation[]; onOpen: (f: PickerFolder) => void }) {
    const { t } = useTranslation();
    const q = filter.trim().toLowerCase();
    const shown = useMemo(() => (q ? folders.filter((f) => f.name.toLowerCase().includes(q)) : folders), [folders, q]);
    if (!shown.length) {
        return <p className="m-0 px-2 py-6 text-center text-[13px] text-[var(--text-secondary)]">{q ? t('documents_drives.picker.no_match', { q: filter.trim() }) : t('documents_drives.picker.empty')}</p>;
    }
    return (
        <ul className="m-0 p-0 list-none" aria-label={t('documents_drives.loc.folder')}>
            {shown.map((f) => <FolderRow key={`${f.driveId ?? ''}|${f.ref}`} folder={f} locations={locations} onOpen={() => onOpen(f)} />)}
        </ul>
    );
}

export default function FolderPicker(props: FolderPickerProps) {
    const { t } = useTranslation();
    const [trail, setTrail] = useState<Level[]>([{ name: props.rootName, connectable: props.rootConnectable }]);
    const [filter, setFilter] = useState('');
    const level = trail[trail.length - 1];
    const browse = useDriveBrowse(props.source, paramsOf(props, level, trail.length === 1));
    const folders = useMemo(() => (browse.data?.pages ?? []).flatMap((p) => p.folders), [browse.data]);
    const levelDrive = browse.data?.pages[0]?.folder.driveId;
    const go = (next: Level[]) => { setTrail(next); setFilter(''); };
    const open = (f: PickerFolder) => go([...trail, { ref: f.ref, driveId: f.driveId ?? levelDrive, name: f.name, connectable: f.connectable, locationId: f.locationId }]);
    const choose = () => props.onChoose({ ...level, driveId: level.driveId ?? levelDrive });

    return (
        <div className="flex min-h-0 flex-col gap-2">
            <DriveBreadcrumb trail={trail.map((l, i) => ({ key: `${i}:${l.ref ?? ''}`, label: l.name }))} label={t('documents_drives.picker.breadcrumb')} onGo={(i) => go(trail.slice(0, i + 1))} />
            <label className="relative block">
                <span className="sr-only">{t('documents_drives.picker.search')}</span>
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" aria-hidden="true" />
                <input type="search" className={`${TEXT_INPUT} pl-9`} value={filter} placeholder={t('documents_drives.picker.search')} onChange={(e) => setFilter(e.target.value)} />
            </label>
            <div className="min-h-[12rem] max-h-[min(22rem,50vh)] overflow-y-auto rounded-lg border border-[var(--border-default)] p-1">
                {browse.isPending && <p role="status" className="m-0 px-2 py-6 text-center text-[13px] text-[var(--text-secondary)]">{t('documents_drives.picker.loading')}</p>}
                {browse.isError && !folders.length && <div className="p-1"><DriveProblemNote error={browse.error} provider={props.provider} at={browse.errorUpdatedAt} onRetry={() => void browse.refetch()} /></div>}
                {browse.isSuccess && <LevelList folders={folders} filter={filter} locations={props.locations ?? []} onOpen={open} />}
                {browse.hasNextPage && (
                    <div className="p-1">
                        <button type="button" className={`${SECONDARY_ACTION} w-full`} disabled={browse.isFetchingNextPage} onClick={() => void browse.fetchNextPage()}>{t('documents_drives.load_more')}</button>
                    </div>
                )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className={`${HINT_TEXT} mt-0 min-w-0 flex-1`}>
                    {level.connectable ? t('documents_drives.picker.chosen', { name: level.name }) : t(trail.length === 1 ? 'documents_drives.picker.open_to_choose' : 'documents_drives.picker.this_not_connectable')}
                </p>
                <button type="button" className={props.quietChoose ? SECONDARY_ACTION : PRIMARY_ACTION} disabled={!level.connectable} onClick={choose}>{props.chooseLabel ?? t('documents_drives.picker.choose_this')}</button>
            </div>
        </div>
    );
}
