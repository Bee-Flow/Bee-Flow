// What a library row is and can do, shared by the list (LibraryList), the grid of cards (LibraryGrid)
// and the template cards (TemplatesView): its actions in a menu, what it says about itself, its
// categories as chips, and in the archive whether it is a template or a text block.

import { Archive, ArchiveRestore, Copy, FileDown, FolderInput, Share2, Trash2 } from 'lucide-react';
import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation from '@/hooks/useTranslation';
import { Tag } from '@/ui/Tag';
import type { Folder, LibraryRow } from '../documentQueries';
import type { EditorMenuItem } from '../editor/EditorBar';
import type { LibraryListProps } from './LibraryList';
import { useDocTypeLabel, usePersonLabel, useVisibilityLabel } from './labels';
import { isNotebookRow } from './useLibrary';

/** What a confirmation is about: archiving a row, or deleting an archived notebook for good. */
export type Ask = (row: LibraryRow, what: 'archive' | 'delete') => void;

/** Archive: the owner; an organisation admin also a team template or section. Never a template a Solution stage manages. */
function mayArchive(row: LibraryRow, props: LibraryListProps): boolean {
    if (row.managed) return false;
    if (row.userId === props.currentUserId) return true;
    if (isNotebookRow(row) || !props.orgAdmin) return false;
    return row.visibility === 'team' && (row.kind === 'template' || row.kind === 'section');
}

/** In the archive, which rows are templates or text blocks (documents need no label). */
export function KindLabel({ row }: { row: LibraryRow }) {
    const { t } = useTranslation();
    if (row.kind !== 'template' && row.kind !== 'section') return null;
    return (
        <span className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-medium border border-[var(--border-default)] text-[var(--text-secondary)]" data-testid={`library-kind-${row.id}`}>
            {row.kind === 'template' ? t('doc_library.kind_template', 'Template') : t('doc_redesign.text_block', 'Text block')}
        </span>
    );
}

/** The "Folder and categories…" entry: for the owner's own, unmanaged rows. */
function fileItem(row: LibraryRow, props: LibraryListProps, busy: boolean, label: string): EditorMenuItem | false {
    if (!props.onFile || row.managed || row.userId !== props.currentUserId) return false;
    return { id: 'file', label, icon: FolderInput, disabled: busy, onSelect: () => props.onFile?.(row) };
}

/**
 * A row's actions, in its menu (FRONTEND-REDESIGN 5.5): outside the archive Share, Make a copy, the
 * template file and Archive; in the archive Restore and, for a notebook, Delete for good.
 */
export function useRowActions(row: LibraryRow, props: LibraryListProps, onAsk: Ask): EditorMenuItem[] {
    const { t } = useTranslation();
    const notebook = isNotebookRow(row);
    const busy = props.busyId === row.id;
    if (props.archivedView) {
        return [
            { id: 'restore', label: t('doc_redesign.row.restore', 'Restore'), icon: ArchiveRestore, disabled: busy, onSelect: () => props.onUnarchive(row) },
            ...(notebook && props.onDeleteForGood && row.userId === props.currentUserId
                ? [{ id: 'delete', label: t('doc_redesign.row.delete_for_good', 'Delete for good'), icon: Trash2, danger: true, disabled: busy, onSelect: () => onAsk(row, 'delete') }] : []),
        ];
    }
    const items: Array<EditorMenuItem | false> = [
        row.userId === props.currentUserId && !!props.onShare && { id: 'share', label: t('doc_redesign.bar.share', 'Share'), icon: Share2, onSelect: () => props.onShare?.(row) },
        !notebook && (row.docType !== 'spreadsheet' || props.spreadsheets === true)
            && { id: 'copy', label: t('doc_redesign.row.copy', 'Make a copy'), icon: Copy, disabled: busy, onSelect: () => props.onDuplicate(row) },
        !!props.onExport && !notebook && row.docType !== 'page' && row.docType !== 'spreadsheet'
            && { id: 'export', label: t('doc_template_file.export_button', 'Template file'), icon: FileDown, disabled: busy, onSelect: () => props.onExport?.(row) },
        fileItem(row, props, busy, t('doc_library.row.file', 'Folder and categories…')),
        mayArchive(row, props) && { id: 'archive', label: t('documents.library.archive_confirm', 'Archive'), icon: Archive, danger: true, disabled: busy, onSelect: () => onAsk(row, 'archive') },
    ];
    return items.filter((x): x is EditorMenuItem => !!x);
}

/** The pieces of what a row says about itself: kind, sources, home, owner, when, edited by, folder. */
export function useRowMetaParts(row: LibraryRow, props: Pick<LibraryListProps, 'people' | 'currentUserId'> & { folders?: Folder[] }) {
    const { t } = useTranslation();
    const rel = useRelativeTime();
    const typeLabel = useDocTypeLabel();
    const sharedLabel = useVisibilityLabel();
    const person = usePersonLabel(props.people, props.currentUserId);
    const sources = !isNotebookRow(row) ? null : row.sourceCount === 1
        ? t('documents.notebook.source_one', '1 source')
        : t('documents.notebook.sources', '{count} sources', { count: row.sourceCount || 0 });
    return {
        type: typeLabel(row.docType),
        sources,
        home: row.projectId ? t('doc_library.in_project', 'In a project') : sharedLabel(row) || t('documents.library.visibility_private', 'Private'),
        owner: person(row.userId),
        when: rel(row.updatedAt),
        edited: row.updatedBy && row.updatedBy !== row.userId ? t('documents.library.edited_by', 'edited by {name}', { name: person(row.updatedBy) }) : null,
        folder: row.folderId ? props.folders?.find((x) => x.id === row.folderId)?.name || null : null,
    };
}

/** The line under a row's name: kind · sources · home · owner · when · edited by · folder. Categories are chips (CategoryChips). */
export function useRowMeta(row: LibraryRow, props: Pick<LibraryListProps, 'people' | 'currentUserId'> & { folders?: Folder[] }): string {
    const m = useRowMetaParts(row, props);
    return [m.type, m.sources, m.home, m.owner, m.when, m.edited, m.folder].filter(Boolean).join(' · ');
}

/** The categories of a row as small chips (the first three, then "+n"). */
export function CategoryChips({ categories }: { categories?: string[] }) {
    const { t } = useTranslation();
    if (!categories?.length) return null;
    const shown = categories.slice(0, 3);
    const more = categories.length - shown.length;
    return (
        <span className="hidden max-w-[260px] items-center gap-1 sm:inline-flex" data-testid="library-categories">
            {shown.map((c) => <Tag key={c} label={c} />)}
            {more > 0 && <Tag label={t('doc_library.more_chips', '+{count}', { count: more })} />}
        </span>
    );
}
