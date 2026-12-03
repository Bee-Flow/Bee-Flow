// The places column: whose and where, in words a person already uses (All, Mine, Shared with me, In projects; one
// Tab stop, the arrow keys move), then the folders (the library's own folder tree, with a new folder), the
// categories, the places outside Bee Flow when a page hands them in (`locations`), then the archive. On a tablet or phone the same places are one menu in the toolbar (placeMenuItems).
import { Archive, File, FolderOpen, FolderPlus, Lock, Tag, Users, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_XS } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';
import type { MenuItem } from '@/ui/Menu';
import { onRovingKeyDown } from '@/ui/rovingFocus';
import type { Folder } from '../documentQueries';
import FolderSidebar from '../library/FolderSidebar';
import { placeLabel } from './overviewWords';
import type { Place } from './useOverviewFilters';

const PLACES: readonly Place[] = ['all', 'mine', 'shared', 'projects'];
const PLACE_ICON: Record<Place, LucideIcon> = { all: File, mine: Lock, shared: Users, projects: FolderOpen };

const ROW = cx('flex h-[34px] w-full min-w-0 items-center gap-2 rounded-[var(--ui-radius-md)] px-2.5 text-left text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] pointer-coarse:h-11', TEXT_MD, FOCUS_RING);
const ACTIVE = 'bg-[var(--ui-bg-selected)] font-medium';

/** Where the list is now: a place, a folder, or the archive. */
export interface Where {
    place: Place;
    folderId: string | undefined;
    archived: boolean;
}

export interface PlacesProps {
    where: Where;
    folders: Folder[];
    counts?: Partial<Record<Place, number>>;
    onPlace: (place: Place) => void;
    onFolder: (id: string | undefined) => void;
    onArchive: () => void;
    onNewFolder: () => void;
    folderActs: { remove: (folder: Folder) => Promise<unknown>; rename: (folder: Folder) => void; newIn: (parent: Folder) => void };
    /** Every category in use, and the one the list is narrowed to ('' for none). */
    categories: string[];
    category: string;
    onCategory: (category: string) => void;
    /**
     * The places outside Bee Flow (connected OneDrive and Nextcloud folders, "Locations"), between the categories and
     * the archive. Absent: nothing is drawn for it.
     */
    locations?: ReactNode;
    /** The same places as items of the places menu (tablet and phone), before the archive. */
    locationItems?: MenuItem[];
    /** A row dragged onto a folder (or onto "Not in a folder", ''): move it there. */
    onDropDocument?: (documentId: string, folderId: string) => void;
}

/** The categories in use, under the folders: one narrows the list, again lets go. */
function Categories({ props }: { props: PlacesProps }) {
    const { t } = useTranslation();
    if (!props.categories.length) return null;
    return (
        <div className="mt-4 flex flex-col gap-0.5" data-testid="overview-categories">
            <h3 className={cx('m-0 pl-2.5 font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>{t('documents_overview.categories', 'Categories')}</h3>
            {props.categories.map((c) => (
                <button key={c} type="button" aria-pressed={props.category === c} className={cx(ROW, props.category === c && ACTIVE)}
                    onClick={() => props.onCategory(props.category === c ? '' : c)}>
                    <Tag className="size-[15px] shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" /><span className="truncate">{c}</span>
                </button>
            ))}
        </div>
    );
}

/** The place chosen, when neither a folder nor the archive is. */
const placeOf = (where: Where): Place | null => (where.archived || where.folderId !== undefined ? null : where.place);

export default function PlacesNav(props: PlacesProps) {
    const { t } = useTranslation();
    const { where, folders } = props;
    const current = placeOf(where);
    const focusable = current ?? 'all';
    return (
        <nav aria-label={t('documents_overview.places', 'Places')} className="flex min-w-0 flex-col gap-0.5" data-testid="overview-places">
            <div role="radiogroup" aria-label={t('documents_overview.places', 'Places')} className="flex flex-col gap-0.5">
                {PLACES.map((place) => {
                    const Icon = PLACE_ICON[place];
                    const count = props.counts?.[place];
                    return (
                        <button key={place} type="button" role="radio" aria-checked={current === place} tabIndex={focusable === place ? 0 : -1} data-roving
                            data-testid={`overview-place-${place}`} className={cx(ROW, current === place && ACTIVE)}
                            onClick={() => props.onPlace(place)} onKeyDown={(e) => onRovingKeyDown(e, PLACES, focusable, props.onPlace)}>
                            <Icon className="size-[15px] shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate">{placeLabel(place, t)}</span>
                            {typeof count === 'number' && <span className={cx('tabular-nums text-[var(--ui-text-muted)]', TEXT_XS)}>{count}</span>}
                        </button>
                    );
                })}
            </div>
            <div className="mt-4 flex items-center justify-between pl-2.5">
                <h3 className={cx('m-0 font-medium text-[var(--ui-text-muted)]', TEXT_XS)}>{t('documents_overview.folders', 'Folders')}</h3>
                <IconButton icon={FolderPlus} label={t('doc_redesign.library.new_folder', 'New folder')} onClick={props.onNewFolder} />
            </div>
            <FolderSidebar folders={folders} folderId={where.archived ? undefined : where.folderId} onFolder={props.onFolder} showAll={false}
                onDelete={props.folderActs.remove} onRename={props.folderActs.rename} onNew={props.folderActs.newIn} onDropDocument={props.onDropDocument} />
            <Categories props={props} />
            {props.locations && <div className="mt-4 flex flex-col gap-0.5" data-testid="overview-locations">{props.locations}</div>}
            <div className="my-2 border-t border-[var(--ui-border)]" />
            <button type="button" className={cx(ROW, where.archived && ACTIVE)} aria-current={where.archived ? 'true' : undefined} onClick={props.onArchive} data-testid="overview-place-archive">
                <Archive className="size-[15px] shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                <span className="truncate">{t('documents_overview.archive', 'Archive')}</span>
            </button>
        </nav>
    );
}

/** The same places as one menu (tablet and phone): the places, the folders, the categories, the locations, the archive. */
export function placeMenuItems(props: PlacesProps, t: ReturnType<typeof useTranslation>['t']): MenuItem[] {
    const current = placeOf(props.where);
    const folderGroup = t('documents_overview.folders', 'Folders');
    return [
        ...PLACES.map((place): MenuItem => ({ id: `place-${place}`, label: placeLabel(place, t), checked: current === place, onSelect: () => props.onPlace(place) })),
        { id: 'folder-none', label: t('documents.library.root', 'Not in a folder'), group: folderGroup, checked: !props.where.archived && props.where.folderId === '', onSelect: () => props.onFolder('') },
        ...props.folders.map((folder): MenuItem => ({ id: `folder-${folder.id}`, label: folder.name, group: folderGroup, checked: !props.where.archived && props.where.folderId === folder.id, onSelect: () => props.onFolder(folder.id) })),
        ...props.categories.map((c): MenuItem => ({ id: `category-${c}`, label: c, group: t('documents_overview.categories', 'Categories'), checked: props.category === c, onSelect: () => props.onCategory(props.category === c ? '' : c) })),
        ...(props.locationItems ?? []),
        { id: 'archive', label: t('documents_overview.archive', 'Archive'), group: ' ', checked: props.where.archived, onSelect: props.onArchive },
    ];
}
