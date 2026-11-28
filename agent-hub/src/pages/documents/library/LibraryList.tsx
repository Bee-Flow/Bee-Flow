// One page of the library: rows with their type, owner and last editor,
// selection for moving and categorising (the rows the reader owns), copy,
// archive (after a confirmation) or, in the archive, restore. The archive holds
// documents, templates and sections together; a template or section says so.
// A notebook row says how many sources it reads and is not copied; it is
// archived like a document, and in the archive it is restored or deleted for
// good (after a confirmation that says so). A template a Solution stage
// manages offers no archive and no selection: the server refuses both.
// Loading, empty and failed are three different screens; while the next page
// or search loads, the current list stays.

import { Archive, ArchiveRestore, BookOpen, Copy, FileDown, FilePenLine, FileText, FolderInput, LayoutTemplate, Presentation, Sheet, Share2, TextCursorInput, Trash2 } from 'lucide-react';
import { useState } from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import EmptyState from '@/components/shared/EmptyState';
import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation from '@/hooks/useTranslation';
import type { Folder, LibraryRow, People } from '../documentQueries';
import { useDocTypeLabel, usePersonLabel, useVisibilityLabel } from './labels';
import { isNotebookRow } from './useLibrary';
import { IconButton } from '@/ui/IconButton';
import { ListRow } from '@/ui/ListRow';
import { Menu } from '@/ui/Menu';
import { Tag } from '@/ui/Tag';
import type { EditorMenuItem } from '../editor/EditorBar';

export interface LibraryListProps {
    rows: LibraryRow[];
    people: People;
    /** The folders, so a row can say where it is filed. */
    folders?: Folder[];
    currentUserId: string | null;
    status: 'loading' | 'error' | 'ok';
    refreshing: boolean;
    archivedView: boolean;
    filtered: boolean;
    selection: string[];
    onSelect: (ids: string[]) => void;
    onOpen: (row: LibraryRow) => void;
    onShare?: (row: LibraryRow) => void;
    onDuplicate: (row: LibraryRow) => void;
    /** Opens the folder-and-categories choice for one row (the row menu's "Folder and categories…"). */
    onFile?: (row: LibraryRow) => void;
    /** Downloads a template or reusable section as a .bftemplate file. */
    onExport?: (row: LibraryRow) => void;
    /** Archives a document or a notebook (the row says which it is). */
    onArchive: (row: LibraryRow) => Promise<unknown>;
    onUnarchive: (row: LibraryRow) => void;
    /** Deletes an archived notebook for good (offered in the archive only). */
    onDeleteForGood?: (row: LibraryRow) => Promise<unknown>;
    onRetry: () => void;
    onCreate: () => void;
    busyId: string | null;
    /** The library view shown: the Templates view has an empty state of its own. */
    view?: 'document' | 'template' | 'section';
    /** Whether this reader may start spreadsheets (and so copy one). */
    spreadsheets?: boolean;
    /** An organisation admin, who may also archive the organisation's team templates and sections. */
    orgAdmin?: boolean;
}

function rowIcon(docType: string) {
    if (docType === 'presentation') return Presentation;
    if (docType === 'page') return FileText;
    if (docType === 'notebook') return BookOpen;
    if (docType === 'spreadsheet') return Sheet;
    // A customer document, as the gallery shows it.
    return FilePenLine;
}

/** What a confirmation is about: archiving a row, or deleting an archived notebook for good. */
type Ask = (row: LibraryRow, what: 'archive' | 'delete') => void;

/** Archive: the owner; an organisation admin also a team template or section. Never a template a Solution stage manages. */
function mayArchive(row: LibraryRow, props: LibraryListProps): boolean {
    if (row.managed) return false;
    if (row.userId === props.currentUserId) return true;
    if (isNotebookRow(row) || !props.orgAdmin) return false;
    return row.visibility === 'team' && (row.kind === 'template' || row.kind === 'section');
}

/** In the archive, which rows are templates or text blocks (documents need no label). */
function KindLabel({ row }: { row: LibraryRow }) {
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

/** The line under a row's name: kind · sources · home · owner · when · edited by · folder. Categories are chips (CategoryChips). */
export function useRowMeta(row: LibraryRow, props: Pick<LibraryListProps, 'people' | 'currentUserId'> & { folders?: Folder[] }): string {
    const { t } = useTranslation();
    const rel = useRelativeTime();
    const typeLabel = useDocTypeLabel();
    const sharedLabel = useVisibilityLabel();
    const person = usePersonLabel(props.people, props.currentUserId);
    const sources = !isNotebookRow(row) ? null : row.sourceCount === 1
        ? t('documents.notebook.source_one', '1 source')
        : t('documents.notebook.sources', '{count} sources', { count: row.sourceCount || 0 });
    const edited = row.updatedBy && row.updatedBy !== row.userId ? t('documents.library.edited_by', 'edited by {name}', { name: person(row.updatedBy) }) : null;
    const home = row.projectId ? t('doc_library.in_project', 'In a project') : sharedLabel(row) || t('documents.library.visibility_private', 'Private');
    const folder = row.folderId ? props.folders?.find((x) => x.id === row.folderId)?.name : null;
    return [typeLabel(row.docType), sources, home, person(row.userId), rel(row.updatedAt), edited, folder].filter(Boolean).join(' · ');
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

function Row({ row, props, onAsk }: { row: LibraryRow; props: LibraryListProps; onAsk: Ask }) {
    const { t } = useTranslation();
    const meta = useRowMeta(row, props);
    const actions = useRowActions(row, props, onAsk);
    const selected = props.selection.includes(row.id);
    const selectable = !props.archivedView && !row.managed && row.userId === props.currentUserId;
    const owner = row.userId === props.currentUserId && !props.archivedView && !!props.onShare;
    return (
        <li className="group/row flex items-center gap-1" data-testid={`library-row-${row.id}`}>
            {selectable ? (
                // The box for bulk actions shows on hover, and stays while anything is selected.
                <input type="checkbox" checked={selected} aria-label={t('documents.library.select', 'Select {name}', { name: row.name })}
                    className={props.selection.length ? 'shrink-0' : 'shrink-0 opacity-0 focus:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100'}
                    onChange={(e) => props.onSelect(e.target.checked ? [...props.selection, row.id] : props.selection.filter((x) => x !== row.id))} />
            ) : <span className="w-[13px] shrink-0" aria-hidden="true" />}
            <div className="min-w-0 flex-1">
                <ListRow icon={row.kind === 'section' ? TextCursorInput : rowIcon(row.docType)} title={row.name} meta={meta} selected={selected}
                    onOpen={props.archivedView ? undefined : () => props.onOpen(row)}
                    trailing={(
                        <>
                            {props.archivedView && <KindLabel row={row} />}
                            <CategoryChips categories={row.categories} />
                            {owner && (
                                <span className="opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 pointer-coarse:hidden">
                                    <IconButton icon={Share2} size="sm" label={t('documents.sharing.title', 'Share {name}', { name: row.name })} onClick={() => props.onShare?.(row)} />
                                </span>
                            )}
                        </>
                    )}
                    menu={actions.length ? <Menu items={actions} label={t('doc_redesign.row.actions', 'Actions for {name}', { name: row.name })} /> : undefined} />
            </div>
        </li>
    );
}

function Body({ props, onAsk }: { props: LibraryListProps; onAsk: Ask }) {
    const { t } = useTranslation();
    if (props.status === 'error') {
        return (
            <div role="alert" className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--error)]/10 text-sm text-[var(--text-primary)] flex items-center gap-3">
                <span className="flex-1">{t('documents.library.load_failed', 'The documents could not be loaded.')}</span>
                <button type="button" className="underline" onClick={props.onRetry}>{t('documents.retry', 'Try again')}</button>
            </div>
        );
    }
    if (props.status === 'loading') {
        return (
            <ul className="space-y-2" role="status" aria-label={t('documents.library.loading', 'Loading documents…')}>
                {[0, 1, 2].map((i) => <li key={i} className="h-[62px] rounded-xl bg-[var(--bg-tertiary)] animate-pulse" />)}
            </ul>
        );
    }
    if (!props.rows.length) {
        if (props.archivedView) return <EmptyState icon={<ArchiveRestore className="w-10 h-10" />} title={t('documents.library.archive_empty', 'Nothing archived')} description={t('documents.library.archive_empty_desc', 'Documents you archive wait here until you restore them.')} />;
        if (props.filtered) return <p className="py-10 text-center text-sm text-[var(--text-tertiary)]">{t('documents.library.no_matches', 'Nothing matches these filters.')}</p>;
        if (props.view === 'section') return <EmptyState icon={<TextCursorInput className="w-10 h-10" />} title={t('doc_library.blocks_empty_title', 'No text blocks yet')} description={t('doc_library.blocks_empty_desc', 'A text block is a piece of text you use again and again, such as a clause or a signature. Place it in any document.')} action={{ label: t('doc_redesign.gallery.new_text_block', 'New text block'), onClick: props.onCreate }} />;
        if (props.view === 'template') return <EmptyState icon={<LayoutTemplate className="w-10 h-10" />} title={t('doc_members.own_templates_empty', 'No templates of your own yet')} description={t('doc_members.own_templates_empty_desc', 'Use a built-in template above, or make your own: it keeps your layout and fields for the next time.')} action={{ label: t('doc_members.make_template', 'Make a template'), onClick: props.onCreate }} />;
        return <EmptyState icon={<FileText className="w-10 h-10" />} title={t('documents.library.empty_title', 'No documents here yet')} description={t('documents.library.empty_desc', 'Start from a template, write a page, or ask Bee in a chat to draft one.')} action={{ label: t('documents.new_button', 'New document'), onClick: props.onCreate }} />;
    }
    return (
        <ul className={`m-0 flex list-none flex-col gap-1 p-0 transition-opacity ${props.refreshing ? 'opacity-60' : ''}`} aria-busy={props.refreshing || undefined} data-testid="library-list">
            {props.rows.map((row) => <Row key={row.id} row={row} props={props} onAsk={onAsk} />)}
        </ul>
    );
}

/** The words of the confirmation: archiving a document, archiving a notebook, deleting a notebook for good. */
function useConfirmText(asked: { row: LibraryRow; what: 'archive' | 'delete' } | null) {
    const { t } = useTranslation();
    const name = asked?.row.name || '';
    if (asked?.what === 'delete') {
        return {
            title: t('doc_archive.delete_title', 'Delete this notebook for good?'),
            description: t('doc_archive.delete_desc', '"{name}" is deleted with its sources, its chat and its versions. This cannot be undone.', { name }),
            confirm: t('doc_archive.delete_confirm', 'Delete for good'),
        };
    }
    const notebook = !!asked && isNotebookRow(asked.row);
    return {
        title: notebook ? t('doc_archive.archive_notebook_title', 'Archive this notebook?') : t('documents.library.archive_title', 'Archive this document?'),
        description: notebook
            ? t('doc_archive.archive_notebook_desc', '"{name}" leaves your library and the project it is filed in, and the people you shared it with can no longer open it. You can restore it from Archived.', { name })
            : t('documents.library.archive_desc', '"{name}" leaves your library and every project it is filed in. You can restore it from Archived; automations that use a saved version keep working.', { name }),
        confirm: t('documents.library.archive_confirm', 'Archive'),
    };
}

/** Archiving a row, or deleting an archived notebook for good, asks first: the ask and its dialog. */
export function useConfirmedActions(props: LibraryListProps) {
    const { t } = useTranslation();
    const [asked, setAsked] = useState<{ row: LibraryRow; what: 'archive' | 'delete' } | null>(null);
    const text = useConfirmText(asked);
    const confirm = async () => {
        if (!asked) return;
        const run = asked.what === 'delete' ? props.onDeleteForGood : props.onArchive;
        await run?.(asked.row).catch(() => undefined);
        setAsked(null);
    };
    const ask: Ask = (row, what) => setAsked({ row, what });
    const dialog = (
        <ConfirmDialog
            open={!!asked}
            title={text.title}
            description={text.description}
            confirmLabel={text.confirm}
            cancelLabel={t('documents.cancel', 'Cancel')}
            destructive
            onConfirm={confirm}
            onCancel={() => setAsked(null)}
        />
    );
    return { ask, dialog };
}

export default function LibraryList(props: LibraryListProps) {
    const confirmed = useConfirmedActions(props);
    return (
        <>
            <Body props={props} onAsk={confirmed.ask} />
            {confirmed.dialog}
        </>
    );
}
