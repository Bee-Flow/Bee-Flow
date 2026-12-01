// What a library row is and can do, shared by the list (LibraryList), the grid of cards (LibraryGrid)
// and the template cards (TemplatesView): its actions in a menu, what it says about itself, its
// categories as chips, and in the archive whether it is a template or a text block.

import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation from '@/hooks/useTranslation';
import type { MenuItem } from '@/ui/Menu';
import { Tag } from '@/ui/Tag';
import type { Folder, LibraryRow } from '../documentQueries';
import { useDocumentMenu } from './documentMenu';
import type { LibraryListProps } from './LibraryList';
import { useDocTypeLabel, usePersonLabel, useVisibilityLabel } from './labels';
import { isNotebookRow } from './useLibrary';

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

/** A row's actions, in its menu: the one document menu (documentMenu.ts), with what the list can do. */
export function useRowActions(row: LibraryRow, props: LibraryListProps): MenuItem[] {
    const menu = useDocumentMenu();
    return menu(row, {
        share: props.onShare, rename: props.onRename, copy: props.onDuplicate, move: props.onMove, exportFile: props.onExport, file: props.onFile,
        archive: props.onArchive, restore: props.onUnarchive, deleteForGood: props.onDeleteForGood,
    }, {
        me: props.currentUserId, orgAdmin: props.orgAdmin, spreadsheets: props.spreadsheets, archived: props.archivedView, busy: props.busyId === row.id,
    });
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
