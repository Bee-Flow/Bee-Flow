// One page of the library: rows (or cards, LibraryGrid) with their kind, home,
// owner and when they changed, selection for acting on several at once (the
// rows the reader owns), and each row's menu (documentMenu.ts); what an action
// does, with its dialog, is the page's (useDocumentDialogs). The archive holds
// documents, templates and text blocks together; a template or text block says
// so. On a wide list the facts are columns, whose headings order it.
// Loading, empty and failed are three different screens; while the next page
// or search loads, the current list stays.

import { ArchiveRestore, ArrowDown, FileText, FolderOpen, LayoutTemplate, TextCursorInput } from 'lucide-react';
import EmptyState from '@/components/shared/EmptyState';
import useTranslation from '@/hooks/useTranslation';
import type { Folder, LibraryRow, People } from '../documentQueries';
import type { LibrarySort } from './useLibrary';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';
import { ListRow } from '@/ui/ListRow';
import { Menu } from '@/ui/Menu';
import { docTypeLook } from './docTypeLook';
import LibraryGrid, { GridSkeleton } from './LibraryGrid';
import { CategoryChips, KindLabel, useRowActions, useRowMeta, useRowMetaParts } from './libraryRowParts';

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
    onRename?: (row: LibraryRow) => void;
    /** Into a project, or out of the one it is in. */
    onMove?: (row: LibraryRow) => void;
    /** Archives a document or a notebook (the row says which it is). */
    onArchive: (row: LibraryRow) => void;
    onUnarchive: (row: LibraryRow) => void;
    /** Deletes an archived document or notebook for good (offered in the archive only, to its owner). */
    onDeleteForGood?: (row: LibraryRow) => void;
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
    /** Looking at one folder that holds nothing: the empty state says so. */
    emptyFolder?: boolean;
    /** The list's order and how to change it: the column headings of the rows. */
    sort?: LibrarySort;
    onSort?: (sort: LibrarySort) => void;
}

/** The columns of a row on a wide list, and of their headings: kind, where it lives, whose it is, when it changed. */
const COLUMNS = 'hidden shrink-0 grid-cols-[130px_150px_110px_90px] gap-3 @[860px]:grid';
const CELL = cx('truncate text-[var(--ui-text-muted)]', TEXT_XS);

/** The headings of the rows; the name and the date order the list. */
function ColumnHeads({ props }: { props: LibraryListProps }) {
    const { t } = useTranslation();
    const { sort, onSort } = props;
    if (!sort || !onSort) return null;
    const head = (label: string, by: LibrarySort, className?: string) => (
        <button type="button" aria-pressed={sort === by} onClick={() => onSort(by)} title={t('documents_library.sort.by', 'Sort by {column}', { column: label })}
            className={cx('flex items-center gap-1 rounded-[var(--ui-radius-sm)] text-left hover:text-[var(--ui-text)]', FOCUS_RING, sort === by && 'font-medium text-[var(--ui-text)]', className)}>
            {label}{sort === by && <ArrowDown className="size-3" aria-hidden="true" />}
        </button>
    );
    return (
        <div className={cx('hidden items-center gap-3 pb-1 pl-[60px] pr-[60px] text-[var(--ui-text-muted)] @[860px]:flex', TEXT_XS)} data-testid="library-columns">
            {head(t('documents_library.column.name', 'Name'), 'name', 'min-w-0 flex-1')}
            <span className={COLUMNS}>
                <span>{t('doc_redesign.filter.kind', 'Kind')}</span>
                <span>{t('documents_library.column.where', 'Where')}</span>
                <span>{t('documents_library.column.owner', 'Owner')}</span>
                {head(t('documents_library.column.changed', 'Changed'), 'updated')}
            </span>
        </div>
    );
}

function Cells({ row, props }: { row: LibraryRow; props: LibraryListProps }) {
    const m = useRowMetaParts(row, props);
    return (
        <span className={COLUMNS}>
            <span className={CELL}>{m.type}</span>
            <span className={CELL}>{[m.home, m.folder].filter(Boolean).join(' · ')}</span>
            <span className={CELL}>{m.owner}</span>
            <span className={CELL}>{m.when}</span>
        </span>
    );
}

function Row({ row, props }: { row: LibraryRow; props: LibraryListProps }) {
    const { t } = useTranslation();
    const meta = useRowMeta(row, props);
    const actions = useRowActions(row, props);
    const selected = props.selection.includes(row.id);
    const selectable = !props.archivedView && !row.managed && row.userId === props.currentUserId;
    const columns = !!props.onSort;
    return (
        <li className="group/row flex items-center gap-1" data-testid={`library-row-${row.id}`}>
            {selectable ? (
                // The box for bulk actions shows on hover, and stays while anything is selected.
                <input type="checkbox" checked={selected} aria-label={t('documents.library.select', 'Select {name}', { name: row.name })}
                    className={props.selection.length ? 'shrink-0' : 'shrink-0 opacity-0 focus:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100'}
                    onChange={(e) => props.onSelect(e.target.checked ? [...props.selection, row.id] : props.selection.filter((x) => x !== row.id))} />
            ) : <span className="w-[13px] shrink-0" aria-hidden="true" />}
            {/* With columns, the line under the name is for a narrow list only. */}
            <div className={cx('min-w-0 flex-1', columns && '@[860px]:[&>div]:min-h-[var(--ui-height-row)] @[860px]:[&_[data-row-meta]]:hidden')}>
                <ListRow icon={docTypeLook(row).icon} title={row.name} meta={meta} selected={selected}
                    onOpen={props.archivedView ? undefined : () => props.onOpen(row)}
                    trailing={(
                        <>
                            {props.archivedView && <KindLabel row={row} />}
                            <CategoryChips categories={row.categories} />
                            {columns && <Cells row={row} props={props} />}
                        </>
                    )}
                    menu={actions.length ? <Menu items={actions} label={t('doc_redesign.row.actions', 'Actions for {name}', { name: row.name })} /> : undefined} />
            </div>
        </li>
    );
}

function Body({ props }: { props: LibraryListProps }) {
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
        if (props.emptyFolder) return <EmptyState icon={<FolderOpen className="w-10 h-10" />} title={t('documents_library.folders.empty_title', 'This folder is empty')} description={t('documents_library.folders.empty_desc', 'Start a document here, or move one here with "Folder and categories…" in its menu.')} action={{ label: t('documents.new_button', 'New document'), onClick: props.onCreate }} />;
        if (props.filtered) return <p className="py-10 text-center text-sm text-[var(--text-tertiary)]">{t('documents.library.no_matches', 'Nothing matches these filters.')}</p>;
        if (props.view === 'section') return <EmptyState icon={<TextCursorInput className="w-10 h-10" />} title={t('doc_library.blocks_empty_title', 'No text blocks yet')} description={t('doc_library.blocks_empty_desc', 'A text block is a piece of text you use again and again, such as a clause or a signature. Place it in any document.')} action={{ label: t('doc_redesign.gallery.new_text_block', 'New text block'), onClick: props.onCreate }} />;
        if (props.view === 'template') return <EmptyState icon={<LayoutTemplate className="w-10 h-10" />} title={t('doc_members.own_templates_empty', 'No templates of your own yet')} description={t('doc_members.own_templates_empty_desc', 'Use a built-in template above, or make your own: it keeps your layout and fields for the next time.')} action={{ label: t('doc_members.make_template', 'Make a template'), onClick: props.onCreate }} />;
        return <EmptyState icon={<FileText className="w-10 h-10" />} title={t('documents.library.empty_title', 'No documents here yet')} description={t('documents.library.empty_desc', 'Start from a template, write a page, or ask Bee in a chat to draft one.')} action={{ label: t('documents.new_button', 'New document'), onClick: props.onCreate }} />;
    }
    if (props.layout === 'grid') return <LibraryGrid props={props} />;
    return (
        <div className="@container">
            <ColumnHeads props={props} />
            <ul className={cx('m-0 flex list-none flex-col gap-1 p-0 transition-opacity', props.refreshing && 'opacity-60')} aria-busy={props.refreshing || undefined} data-testid="library-list">
                {props.rows.map((row) => <Row key={row.id} row={row} props={props} />)}
            </ul>
        </div>
    );
}

export default function LibraryList(props: LibraryListProps) {
    return <Body props={props} />;
}
