// Where the list is, above it, as any file app shows it: "Documents › Customers › 2026" inside a folder, "Documents ›
// Archive" in the archive, "Documents › Not in a folder". Every step but the last goes back up; on a phone, where the
// places are a menu, this is the only line that says where you are.
import { ChevronRight } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import type { Folder } from '../documentQueries';
import type { Where } from './PlacesNav';

interface Crumb { id: string; label: string; go?: () => void }

/** The folder and the folders above it, the outermost first. */
export function folderTrail(id: string, folders: readonly Folder[]): Folder[] {
    const trail: Folder[] = [];
    const seen = new Set<string>();
    let at = folders.find((f) => f.id === id);
    while (at && !seen.has(at.id)) {
        trail.unshift(at);
        seen.add(at.id);
        const parent = at.parentId;
        at = folders.find((f) => f.id === parent);
    }
    return trail;
}

export interface CrumbsProps {
    where: Where;
    folders: readonly Folder[];
    onAll: () => void;
    onFolder: (id: string) => void;
}

function crumbsOf({ where, folders, onAll, onFolder }: CrumbsProps, t: ReturnType<typeof useTranslation>['t']): Crumb[] | null {
    const home: Crumb = { id: 'home', label: t('documents.title', 'Documents'), go: onAll };
    if (where.archived) return [home, { id: 'archive', label: t('documents_overview.archive', 'Archive') }];
    if (where.folderId === '') return [home, { id: 'root', label: t('documents.library.root', 'Not in a folder') }];
    if (!where.folderId) return null;
    const trail = folderTrail(where.folderId, folders);
    if (!trail.length) return null;
    return [home, ...trail.map((f, i): Crumb => ({ id: f.id, label: f.name, go: i < trail.length - 1 ? () => onFolder(f.id) : undefined }))];
}

export default function Crumbs(props: CrumbsProps) {
    const { t } = useTranslation();
    const crumbs = crumbsOf(props, t);
    if (!crumbs) return null;
    return (
        <nav aria-label={t('documents_overview.crumbs', 'You are here')} data-testid="overview-crumbs" className="min-w-0 px-2">
            <ol className={cx('m-0 flex min-w-0 list-none flex-wrap items-center gap-1 p-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {crumbs.map((c, i) => (
                    <li key={c.id} className="flex min-w-0 items-center gap-1">
                        {i > 0 && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />}
                        {c.go
                            ? <button type="button" onClick={c.go} className={cx('truncate rounded-sm hover:text-[var(--ui-text)] hover:underline underline-offset-2', FOCUS_RING)}>{c.label}</button>
                            : <span aria-current="page" className="truncate font-medium text-[var(--ui-text)]">{c.label}</span>}
                    </li>
                ))}
            </ol>
        </nav>
    );
}
