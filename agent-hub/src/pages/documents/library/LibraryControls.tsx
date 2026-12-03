// The library's controls: the one toolbar row (the search field, the kinds as
// chips, one Filter button for Home, sort, category and, on the Templates tab,
// the folder, and cards-or-rows), and the bar that acts on the selected
// documents (move to a folder, add categories, or clear them after a
// confirmation).

import { LayoutGrid, List, SlidersHorizontal } from 'lucide-react';
import { useRef, useState } from 'react';
import type React from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import useOutsideDismiss from '@/hooks/useOutsideDismiss';
import useTranslation from '@/hooks/useTranslation';
import { useViewport } from '@/hooks/useViewport';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { FIELD, SearchField, Select } from '@/ui/fields';
import { FilterChip } from '@/ui/FilterChip';
import { SegmentedControl } from '@/ui/SegmentedControl';
import scopedStorage from '@/utils/scopedStorage';
import type { Folder } from '../documentQueries';
import { parseCategories } from './categoryFiling';
import { formatLook } from './docTypeLook';
import { folderOptions } from './folderPath';
import { formatApplies, type LibraryFormat, type LibrarySort, type LibraryTab, type useLibraryFilters } from './useLibrary';

const BUTTON = 'inline-flex items-center gap-1.5 h-9 px-3 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] text-[length:var(--ui-text-sm)] font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] disabled:opacity-50';

/** The Home filter's value for the archive: the archive is a place a document can be, next to private and shared. */
const ARCHIVED_HOME = 'archived';

/** The kinds this reader can filter on in this tab: notebooks and spreadsheets only where the server lists them. */
function useKinds(f: ReturnType<typeof useLibraryFilters>, notebooks: boolean, spreadsheets: boolean) {
    const { t } = useTranslation();
    const kinds: Array<{ value: LibraryFormat; label: string }> = [
        { value: '', label: t('doc_redesign.filter.kind_all', 'All kinds') },
        { value: 'page', label: t('documents_library.kind.pages', 'Pages') },
        ...(spreadsheets ? [{ value: 'spreadsheet' as const, label: t('documents.sheet.type_filter', 'Spreadsheets') }] : []),
        { value: 'designed', label: t('doc_gallery.type_filter_customer', 'Customer documents') },
        { value: 'presentation', label: t('documents.library.type_presentations', 'Presentations') },
        ...(notebooks ? [{ value: 'notebook' as const, label: t('documents.notebook.type_filter', 'Notebooks') }] : []),
    ];
    return kinds.filter((x) => formatApplies(x.value, f.kind, f.archived));
}

/** The folder select's value for "not in a folder" (the filter's own value for it is ''). */
const ROOT_FOLDER = 'root';

/** The folder as a choice of the toolbar: every folder, not in a folder, or all. */
function FolderField({ f, folders }: { f: ReturnType<typeof useLibraryFilters>; folders: Folder[] }) {
    const { t } = useTranslation();
    const value = f.folderId === undefined ? '' : f.folderId === '' ? ROOT_FOLDER : f.folderId;
    const options = folderOptions(folders);
    return (
        <Select value={value} aria-label={t('doc_library.folder_filter', 'Folder')}
            onChange={(e) => f.setFolderId(e.target.value === '' ? undefined : e.target.value === ROOT_FOLDER ? '' : e.target.value)}>
            <option value="">{t('doc_library.folder_all', 'All folders')}</option>
            <option value={ROOT_FOLDER}>{t('documents.library.root', 'Not in a folder')}</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </Select>
    );
}

/** The category filter: a choice of the categories in use (a category typed that is not listed still filters). */
function CategoryField({ f, categories, idPrefix }: { f: ReturnType<typeof useLibraryFilters>; categories: string[]; idPrefix: string }) {
    const { t } = useTranslation();
    const listed = f.category && !categories.includes(f.category) ? [f.category, ...categories] : categories;
    if (!listed.length) {
        return <input className={`${FIELD} w-36`} value={f.category} onChange={(e) => f.setCategory(e.target.value)} placeholder={t('documents.library.category_placeholder', 'Filter by category')} aria-label={t('documents.library.category', 'Category')} />;
    }
    return (
        <Select value={f.category} onChange={(e) => f.setCategory(e.target.value)} aria-label={t('documents.library.category', 'Category')} data-testid={`${idPrefix}-category`}>
            <option value="">{t('doc_library.category_all', 'All categories')}</option>
            {listed.map((c) => <option key={c} value={c}>{c}</option>)}
        </Select>
    );
}

/** One choice of the Filter panel under its own words; the field itself carries the name for a screen reader. */
function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="flex flex-col gap-1 [&>*]:w-full">
            <span aria-hidden="true" className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{label}</span>
            {children}
        </div>
    );
}

/** Kind, Home, sort, category and (on the Templates tab) folder: in the row on a wide screen, in the Filter drawer on a phone. */
function FilterFields({ f, tab, notebooks, spreadsheets, folders, categories, idPrefix, kindSelect = true }: { f: ReturnType<typeof useLibraryFilters>; tab: LibraryTab; notebooks: boolean; spreadsheets: boolean; folders?: Folder[]; categories?: string[]; idPrefix: string; /** The kind as a select (the phone's drawer); on a wide screen it is the row of type chips. */ kindSelect?: boolean }) {
    const { t } = useTranslation();
    const kinds = useKinds(f, notebooks, spreadsheets);
    const home = f.archived ? ARCHIVED_HOME : f.visibility;
    const onHome = (value: string) => {
        f.setArchived(value === ARCHIVED_HOME);
        f.setVisibility(value === ARCHIVED_HOME ? '' : value);
    };
    const documents = tab === 'documents';
    return (
        <>
            {documents && (
                <>
                    {kindSelect && <Labelled label={t('doc_redesign.filter.kind', 'Kind')}><Select id={`${idPrefix}-kind`} value={formatApplies(f.format, f.kind, f.archived) ? f.format : ''} onChange={(e) => f.setFormat(e.target.value as LibraryFormat)}
                        aria-label={t('doc_redesign.filter.kind', 'Kind')} data-testid={`${idPrefix}-kind`}>
                        {kinds.map((k) => <option key={k.value || 'all'} value={k.value}>{k.label}</option>)}
                    </Select></Labelled>}
                    <Labelled label={t('documents_library.filter.where', 'Where it lives')}><Select value={home} onChange={(e) => onHome(e.target.value)} aria-label={t('doc_redesign.filter.home', 'Home')} data-testid={`${idPrefix}-home`}>
                        <option value="">{t('doc_gallery.visibility_all', 'Private and shared')}</option>
                        <option value="private">{t('documents.library.visibility_private', 'Private')}</option>
                        {/* The server's "team" is every shared document: with some people or with everyone. */}
                        <option value="team">{t('doc_gallery.visibility_shared', 'Shared')}</option>
                        <option value="restricted">{t('doc_followups.visibility_restricted', 'Shared with people')}</option>
                        <option value="organisation">{t('doc_followups.visibility_organisation', 'Whole organisation')}</option>
                        <option value={ARCHIVED_HOME}>{t('documents.library.archived', 'Archived')}</option>
                    </Select></Labelled>
                    <Labelled label={t('documents.library.sort', 'Sort')}><Select value={f.sort} onChange={(e) => f.setSort(e.target.value as LibrarySort)} aria-label={t('documents.library.sort', 'Sort')}>
                        <option value="updated">{t('documents_library.sort.updated', 'Changed last')}</option>
                        <option value="oldest">{t('documents_library.sort.oldest', 'Changed longest ago')}</option>
                        <option value="created">{t('documents_library.sort.created', 'Newest')}</option>
                        <option value="name">{t('documents.library.sort_name', 'Name')}</option>
                    </Select></Labelled>
                </>
            )}
            <Labelled label={t('documents.library.category', 'Category')}><CategoryField f={f} categories={categories || []} idPrefix={idPrefix} /></Labelled>
            {!!folders?.length && <Labelled label={t('doc_library.folder_filter', 'Folder')}><FolderField f={f} folders={folders} /></Labelled>}
        </>
    );
}

/** Cards or rows: the reader's own choice, kept on this device (cards until they choose). */
export type LibraryLayout = 'grid' | 'list';
const LAYOUT_KEY = 'documents.libraryLayout';

export function useLibraryLayout(): [LibraryLayout, (next: LibraryLayout) => void] {
    const [layout, setLayout] = useState<LibraryLayout>(() => (scopedStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid'));
    return [layout, (next) => { setLayout(next); scopedStorage.setItem(LAYOUT_KEY, next); }];
}

/**
 * The kinds as a row of chips, each with its type's icon and colour (the same as on the cards), so the
 * filter doubles as the key to what the colours mean. One is chosen at a time; "All" clears it.
 */
function TypeChips({ f, notebooks, spreadsheets }: { f: ReturnType<typeof useLibraryFilters>; notebooks: boolean; spreadsheets: boolean }) {
    const { t } = useTranslation();
    const kinds = useKinds(f, notebooks, spreadsheets);
    const current = formatApplies(f.format, f.kind, f.archived) ? f.format : '';
    return (
        <div role="group" aria-label={t('doc_redesign.filter.kind', 'Kind')} className="hidden min-w-0 flex-1 items-center gap-1 @[1080px]:flex" data-testid="documents-type-chips">
            {kinds.map((k) => {
                const look = formatLook(k.value);
                const Icon = look?.icon;
                const on = current === k.value;
                return (
                    <button key={k.value || 'all'} type="button" aria-pressed={on} onClick={() => f.setFormat(k.value)} data-testid={`documents-type-${k.value || 'all'}`}
                        className={cx('inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 transition-colors duration-[var(--ui-motion-fast)]', TEXT_SM, FOCUS_RING,
                            on ? 'bg-[var(--ui-bg-selected)] font-medium text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)]')}>
                        {Icon && <Icon aria-hidden="true" className={cx('size-3.5', look.ink)} strokeWidth={2} />}
                        {k.label}
                    </button>
                );
            })}
        </div>
    );
}

/** The kinds as one select, where the row of chips does not fit on one line. */
function TypeSelect({ f, notebooks, spreadsheets }: { f: ReturnType<typeof useLibraryFilters>; notebooks: boolean; spreadsheets: boolean }) {
    const { t } = useTranslation();
    const kinds = useKinds(f, notebooks, spreadsheets);
    return (
        <div className="hidden min-w-0 flex-1 sm:flex @[1080px]:hidden">
            <Select value={formatApplies(f.format, f.kind, f.archived) ? f.format : ''} onChange={(e) => f.setFormat(e.target.value as LibraryFormat)}
                aria-label={t('documents_library.kind.choose', 'Kind of document')} data-testid="documents-type-select" className="h-8">
                {kinds.map((k) => <option key={k.value || 'all'} value={k.value}>{k.label}</option>)}
            </Select>
        </div>
    );
}

type ToolbarFilters = ReturnType<typeof useLibraryFilters>;

/** On the Templates tab: whole templates, or text blocks (the pieces reused inside documents and templates). */
function TemplateKindChips({ f }: { f: ToolbarFilters }) {
    const { t } = useTranslation();
    const kinds = [
        { kind: 'template' as const, label: t('documents.library.templates', 'Templates') },
        { kind: 'section' as const, label: t('doc_redesign.text_blocks', 'Text blocks') },
    ];
    // Another kind is another list: the folder and category of the one do not carry over.
    const choose = (kind: 'template' | 'section') => { f.setCategory(''); f.setPlace({ kind, folderId: undefined }); };
    return (
        <div role="group" aria-label={t('doc_library.template_kind', 'Templates or text blocks')} className="flex min-w-0 flex-1 items-center gap-1" data-testid="documents-template-kinds">
            {kinds.map(({ kind, label }) => <FilterChip key={kind} label={label} selected={f.kind === kind} onChange={() => choose(kind)} />)}
        </div>
    );
}

/** How many of the Filter button's choices are not at their default: the kind has its own chips on a wide screen. */
function activeFilters(f: ToolbarFilters, tab: LibraryTab, folders: Folder[] | undefined, isMobile: boolean): number {
    const documents = tab === 'documents';
    const chosen = [isMobile && documents && f.format, documents && f.visibility, f.category, documents && f.archived, !!folders?.length && f.folderId !== undefined];
    return chosen.filter(Boolean).length;
}

/**
 * The one Filter button and what it opens: Home (private, shared, the archive), sort, category and, on the
 * Templates tab, the folder. A small panel under the button; a drawer on a phone, where the kind is a choice
 * in it too.
 */
function FilterButton({ f, tab, notebooks, spreadsheets, folders, categories }: {
    f: ToolbarFilters; tab: LibraryTab; notebooks: boolean; spreadsheets: boolean; folders?: Folder[]; categories?: string[];
}) {
    const { t } = useTranslation();
    const { isMobile } = useViewport();
    const [open, setOpen] = useState(false);
    const panelRef = useRef<HTMLDivElement | null>(null);
    useOutsideDismiss(panelRef, () => setOpen(false), { enabled: open && !isMobile });
    const active = activeFilters(f, tab, folders, isMobile);
    const title = t('doc_redesign.filter.title', 'Filter documents');
    const done = <Button variant="primary" onClick={() => setOpen(false)}>{t('doc_redesign.filter.done', 'Show documents')}</Button>;
    const fields = (idPrefix: string, kindSelect: boolean) => <FilterFields f={f} tab={tab} notebooks={notebooks} spreadsheets={spreadsheets} folders={folders} categories={categories} idPrefix={idPrefix} kindSelect={kindSelect} />;
    return (
        <div ref={panelRef} className="relative shrink-0">
            <Button size="sm" variant="ghost" icon={SlidersHorizontal} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((v) => !v)} data-testid="documents-filter-button">
                {active ? t('doc_redesign.filter.button_count', 'Filter ({count})', { count: active }) : t('doc_redesign.filter.button', 'Filter')}
            </Button>
            {open && !isMobile && (
                <div role="dialog" aria-label={title} data-testid="documents-filters-row"
                    className="absolute right-0 top-full z-30 mt-2 flex w-72 flex-col gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-3 shadow-[var(--ui-shadow-float)] [&>*]:w-full">
                    {fields('documents-filter', false)}
                    {done}
                </div>
            )}
            <Drawer open={open && isMobile} onClose={() => setOpen(false)} title={title} footer={done}>
                <div className="flex flex-col gap-3 [&>*]:w-full">
                    {open && isMobile && fields('documents-drawer', true)}
                </div>
            </Drawer>
        </div>
    );
}

/**
 * The library's toolbar, one row (GUI review 2026-11-30: there were five rows of controls before the first
 * document): the search field, on the Documents tab the kinds as chips, the Filter button and cards-or-rows
 * as two icons.
 */
export function LibraryToolbar({ f, tab, notebooks, spreadsheets, folders, categories, layout, onLayout }: {
    f: ToolbarFilters; tab: LibraryTab; notebooks: boolean; spreadsheets: boolean;
    /** The categories in use on the documents shown: the category filter's choices. */
    categories?: string[];
    /** The folders, where the folder is a choice of the toolbar (the Templates tab); left out beside the folder column. */
    folders?: Folder[];
    /** Cards or rows, where the tab offers the choice (Documents). */
    layout?: LibraryLayout;
    onLayout?: (next: LibraryLayout) => void;
}) {
    const { t } = useTranslation();
    return (
        <div className="@container w-full min-w-0"><div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap" data-testid="documents-toolbar">
            <SearchField value={f.query} onChange={f.setQuery} label={t('find.filter.documents', 'Filter documents')}
                placeholder={t('doc_redesign.filter.placeholder', 'Filter by title…')} wrapperClassName="w-full min-w-0 sm:w-[200px] sm:flex-none" />
            {tab === 'documents' ? (
                <>
                    <TypeChips f={f} notebooks={notebooks} spreadsheets={spreadsheets} />
                    <TypeSelect f={f} notebooks={notebooks} spreadsheets={spreadsheets} />
                </>
            ) : <TemplateKindChips f={f} />}
            <FilterButton f={f} tab={tab} notebooks={notebooks} spreadsheets={spreadsheets} folders={folders} categories={categories} />
            {layout && onLayout && (
                <SegmentedControl iconOnly className="hidden shrink-0 sm:inline-flex" label={t('doc_library.layout', 'Show as')} value={layout} onChange={onLayout}
                    options={[{ id: 'grid', label: t('doc_library.layout_grid', 'Cards'), icon: LayoutGrid }, { id: 'list', label: t('doc_library.layout_list', 'List'), icon: List }]} />
            )}
        </div></div>
    );
}

/** Clearing categories takes them off every selected document: it asks first. */
function ClearCategories({ count, busy, onClear }: { count: number; busy: boolean; onClear: () => void }) {
    const { t } = useTranslation();
    const [asking, setAsking] = useState(false);
    return (
        <>
            <button type="button" className={BUTTON} disabled={busy} onClick={() => setAsking(true)}>{t('doc_gallery.clear_categories', 'Clear categories')}</button>
            <ConfirmDialog
                open={asking}
                title={t('doc_gallery.clear_categories_title', 'Clear the categories?')}
                description={count === 1
                    ? t('doc_gallery.clear_categories_desc_one', 'Every category is taken off the selected document. The document itself stays as it is.')
                    : t('doc_gallery.clear_categories_desc', 'Every category is taken off the {count} selected documents. The documents themselves stay as they are.', { count })}
                confirmLabel={t('doc_gallery.clear_categories', 'Clear categories')}
                cancelLabel={t('documents.cancel', 'Cancel')}
                destructive
                onConfirm={() => { setAsking(false); onClear(); }}
                onCancel={() => setAsking(false)}
            />
        </>
    );
}

export function BulkBar({ count, folders, busy, onMove, onArchive, onAddCategories, onClearCategories, onClear }: {
    count: number; folders: Folder[]; busy: boolean;
    /** Archives every selected document. */
    onArchive: () => void;
    onMove: (folderId: string | null) => void;
    /** Adds to each document's own categories; never replaces them. */
    onAddCategories: (categories: string[]) => void;
    onClearCategories: () => void;
    onClear: () => void;
}) {
    const { t } = useTranslation();
    const [categories, setCategories] = useState('');
    if (!count) return null;
    const added = parseCategories(categories);
    return (
        <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)]" data-testid="library-bulk">
            <span className="text-xs font-medium text-[var(--text-primary)]">{t('documents.library.selected', '{count} selected', { count })}</span>
            <Select value="" disabled={busy} aria-label={t('documents.library.move', 'Move to folder')} onChange={(e) => { if (e.target.value) onMove(e.target.value === 'root' ? null : e.target.value); }}>
                <option value="">{t('documents.library.move_to', 'Move to…')}</option>
                <option value="root">{t('documents.library.root', 'Not in a folder')}</option>
                {folderOptions(folders).map((folder) => <option key={folder.id} value={folder.id}>{folder.label}</option>)}
            </Select>
            <input className={`${FIELD} w-56`} value={categories} onChange={(e) => setCategories(e.target.value)} placeholder={t('documents.library.categories_placeholder', 'Categories, separated by commas')} aria-label={t('documents.library.categories', 'Categories')} />
            <button type="button" className={BUTTON} disabled={busy || !added.length} onClick={() => { onAddCategories(added); setCategories(''); }}>{t('doc_gallery.add_categories', 'Add categories')}</button>
            <ClearCategories count={count} busy={busy} onClear={onClearCategories} />
            <button type="button" className={BUTTON} disabled={busy} onClick={onArchive}>{t('documents.library.archive_confirm', 'Archive')}</button>
            <button type="button" className="text-xs underline ml-auto text-[var(--text-secondary)]" onClick={onClear}>{t('documents.library.clear_selection', 'Clear selection')}</button>
        </div>
    );
}
