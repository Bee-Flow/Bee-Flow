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

import { ArchiveRestore, FileText, LayoutTemplate, Share2, TextCursorInput } from 'lucide-react';
import { useState } from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import EmptyState from '@/components/shared/EmptyState';
import useTranslation from '@/hooks/useTranslation';
import type { Folder, LibraryRow, People } from '../documentQueries';
import { isNotebookRow } from './useLibrary';
import { IconButton } from '@/ui/IconButton';
import { ListRow } from '@/ui/ListRow';
import { Menu } from '@/ui/Menu';
import { docTypeLook } from './docTypeLook';
import LibraryGrid, { GridSkeleton } from './LibraryGrid';
import { CategoryChips, KindLabel, useRowActions, useRowMeta, type Ask } from './libraryRowParts';

// Shared with the template cards (TemplatesView), which import them from here.
export { CategoryChips, useRowActions, useRowMeta } from './libraryRowParts';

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
    /** Cards with a picture of each document (the Documents tab's default), or rows. */
    layout?: 'grid' | 'list';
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
                <ListRow icon={docTypeLook(row).icon} title={row.name} meta={meta} selected={selected}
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
        if (props.layout === 'grid') return <GridSkeleton label={t('documents.library.loading', 'Loading documents…')} />;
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
    if (props.layout === 'grid') return <LibraryGrid props={props} onAsk={onAsk} />;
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
