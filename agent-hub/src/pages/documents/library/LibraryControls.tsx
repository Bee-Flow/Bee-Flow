// The library's controls: the one toolbar row (filter field, Kind, Home,
// sort, category, and on the Templates tab, which has no folder column, the
// folder; on a phone the filter field and one Filter button), and the
// bar that acts on the selected documents (move to a folder, add categories,
// or clear them after a confirmation).

import { LayoutGrid, List, Search, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { SegmentedControl } from '@/ui/SegmentedControl';
import scopedStorage from '@/utils/scopedStorage';
import type { Folder } from '../documentQueries';
import { parseCategories } from './categoryFiling';
import { formatLook } from './docTypeLook';
import { formatApplies, type LibraryFormat, type LibraryTab, type useLibraryFilters } from './useLibrary';

const CONTROL = 'h-8 rounded-lg border border-[var(--border-default)] bg-[var(--bg-card)] px-2.5 text-xs min-w-0 text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-primary)]';
const BUTTON = 'inline-flex items-center gap-1.5 h-8 px-3 rounded-[10px] border border-[var(--border-default)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--item-hover-bg)] disabled:opacity-50';

/** The Home filter's value for the archive: the archive is a place a document can be, next to private and shared. */
const ARCHIVED_HOME = 'archived';

/** The kinds this reader can filter on in this tab: notebooks and spreadsheets only where the server lists them. */
function useKinds(f: ReturnType<typeof useLibraryFilters>, notebooks: boolean, spreadsheets: boolean) {
    const { t } = useTranslation();
    const kinds: Array<{ value: LibraryFormat; label: string }> = [
        { value: '', label: t('doc_redesign.filter.kind_all', 'All kinds') },
        { value: 'page', label: t('doc_redesign.filter.kind_text', 'Text') },
        ...(spreadsheets ? [{ value: 'spreadsheet' as const, label: t('documents.sheet.type_filter', 'Spreadsheets') }] : []),
        { value: 'designed', label: t('doc_gallery.type_filter_customer', 'Customer documents') },
        { value: 'presentation', label: t('documents.library.type_presentations', 'Presentations') },
        ...(notebooks ? [{ value: 'notebook' as const, label: t('documents.notebook.type_filter', 'Notebooks') }] : []),
    ];
    return kinds.filter((x) => formatApplies(x.value, f.kind, f.archived));
}

/** The folder select's value for "not in a folder" (the filter's own value for it is ''). */
const ROOT_FOLDER = 'root';

/** A folder by its path, so two folders of one name in different places differ. */
function folderPath(folder: Folder, folders: Folder[]): string {
    const names = [folder.name];
    const seen = new Set([folder.id]);
    let parent = folders.find((x) => x.id === folder.parentId);
    while (parent && !seen.has(parent.id)) {
        names.unshift(parent.name);
        seen.add(parent.id);
        parent = folders.find((x) => x.id === parent?.parentId);
    }
    return names.join(' / ');
}

/** The folder as a choice of the toolbar: every folder, not in a folder, or all. */
function FolderField({ f, folders }: { f: ReturnType<typeof useLibraryFilters>; folders: Folder[] }) {
    const { t } = useTranslation();
    const value = f.folderId === undefined ? '' : f.folderId === '' ? ROOT_FOLDER : f.folderId;
    const options = folders.map((folder) => ({ id: folder.id, label: folderPath(folder, folders) })).sort((a, b) => a.label.localeCompare(b.label));
    return (
        <select className={CONTROL} value={value} aria-label={t('doc_library.folder_filter', 'Folder')}
            onChange={(e) => f.setFolderId(e.target.value === '' ? undefined : e.target.value === ROOT_FOLDER ? '' : e.target.value)}>
            <option value="">{t('doc_library.folder_all', 'All folders')}</option>
            <option value={ROOT_FOLDER}>{t('documents.library.root', 'Not in a folder')}</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
    );
}

/** The category filter: a choice of the categories in use (a category typed that is not listed still filters). */
function CategoryField({ f, categories, idPrefix }: { f: ReturnType<typeof useLibraryFilters>; categories: string[]; idPrefix: string }) {
    const { t } = useTranslation();
    const listed = f.category && !categories.includes(f.category) ? [f.category, ...categories] : categories;
    if (!listed.length) {
        return <input className={`${CONTROL} w-36`} value={f.category} onChange={(e) => f.setCategory(e.target.value)} placeholder={t('documents.library.category_placeholder', 'Filter by category')} aria-label={t('documents.library.category', 'Category')} />;
    }
    return (
        <select className={CONTROL} value={f.category} onChange={(e) => f.setCategory(e.target.value)} aria-label={t('documents.library.category', 'Category')} data-testid={`${idPrefix}-category`}>
            <option value="">{t('doc_library.category_all', 'All categories')}</option>
            {listed.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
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
                    {kindSelect && <select id={`${idPrefix}-kind`} className={CONTROL} value={formatApplies(f.format, f.kind, f.archived) ? f.format : ''} onChange={(e) => f.setFormat(e.target.value as LibraryFormat)}
                        aria-label={t('doc_redesign.filter.kind', 'Kind')} data-testid={`${idPrefix}-kind`}>
                        {kinds.map((k) => <option key={k.value || 'all'} value={k.value}>{k.label}</option>)}
                    </select>}
                    <select className={CONTROL} value={home} onChange={(e) => onHome(e.target.value)} aria-label={t('doc_redesign.filter.home', 'Home')} data-testid={`${idPrefix}-home`}>
                        <option value="">{t('doc_gallery.visibility_all', 'Private and shared')}</option>
                        <option value="private">{t('documents.library.visibility_private', 'Private')}</option>
                        {/* The server's "team" is every shared document: with some people or with everyone. */}
                        <option value="team">{t('doc_gallery.visibility_shared', 'Shared')}</option>
                        <option value="restricted">{t('doc_followups.visibility_restricted', 'Shared with people')}</option>
                        <option value="organisation">{t('doc_followups.visibility_organisation', 'Whole organisation')}</option>
                        <option value={ARCHIVED_HOME}>{t('documents.library.archived', 'Archived')}</option>
                    </select>
                    <select className={CONTROL} value={f.sort} onChange={(e) => f.setSort(e.target.value as 'updated' | 'name')} aria-label={t('documents.library.sort', 'Sort')}>
                        <option value="updated">{t('documents.library.sort_updated', 'Recently updated')}</option>
                        <option value="name">{t('documents.library.sort_name', 'Name')}</option>
                    </select>
                </>
            )}
            <CategoryField f={f} categories={categories || []} idPrefix={idPrefix} />
            {!!folders?.length && <FolderField f={f} folders={folders} />}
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
        <div role="group" aria-label={t('doc_redesign.filter.kind', 'Kind')} className="hidden min-w-0 flex-wrap items-center gap-1.5 sm:flex" data-testid="documents-type-chips">
            {kinds.map((k) => {
                const look = formatLook(k.value);
                const Icon = look?.icon;
                const on = current === k.value;
                return (
                    <button key={k.value || 'all'} type="button" aria-pressed={on} onClick={() => f.setFormat(k.value)} data-testid={`documents-type-${k.value || 'all'}`}
                        className={cx('inline-flex h-[var(--ui-height-control-sm)] shrink-0 items-center gap-1.5 rounded-full border px-3 font-medium transition-colors', TEXT_SM, FOCUS_RING,
                            on ? 'border-[var(--ui-text)] bg-[var(--ui-bg-selected)] text-[var(--ui-text)]' : 'border-[var(--ui-border)] bg-[var(--ui-bg-surface)] text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)]')}>
                        {Icon && <Icon aria-hidden="true" className={cx('size-3.5', look.ink)} strokeWidth={2} />}
                        {k.label}
                    </button>
                );
            })}
        </div>
    );
}

/**
 * The library's toolbar (FRONTEND-REDESIGN 5.5, redrawn 2026-11-29): the filter field, Home (private,
 * shared, the archive), sort and category, with cards-or-rows at the end; on the Documents tab a second
 * row of type chips. On a phone the row is the filter field and one Filter button, which opens the
 * same choices (the kind as a select) in a drawer.
 */
export function LibraryToolbar({ f, tab, notebooks, spreadsheets, folders, categories, layout, onLayout }: {
    f: ReturnType<typeof useLibraryFilters>; tab: LibraryTab; notebooks: boolean; spreadsheets: boolean;
    /** The categories in use on the documents shown: the category filter's choices. */
    categories?: string[];
    /** The folders, where the folder is a choice of the toolbar (the Templates tab); left out beside the folder column. */
    folders?: Folder[];
    /** Cards or rows, where the tab offers the choice (Documents). */
    layout?: LibraryLayout;
    onLayout?: (next: LibraryLayout) => void;
}) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const active = [tab === 'documents' && f.format, tab === 'documents' && f.visibility, f.category].filter(Boolean).length + (tab === 'documents' && f.archived ? 1 : 0) + (folders?.length && f.folderId !== undefined ? 1 : 0);
    return (
        <div className="flex w-full min-w-0 flex-col gap-3">
        <div className="flex w-full min-w-0 items-center gap-2" data-testid="documents-toolbar">
            <label className="relative block min-w-0 flex-1 sm:max-w-[240px]">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-[var(--text-tertiary)]" aria-hidden="true" />
                <input value={f.query} onChange={(e) => f.setQuery(e.target.value)}
                    placeholder={t('doc_redesign.filter.placeholder', 'Filter by title…')}
                    aria-label={t('find.filter.documents', 'Filter documents')} className={`${CONTROL} w-full pl-8 pr-2`} />
            </label>
            <div className="hidden min-w-0 items-center gap-2 sm:flex" data-testid="documents-filters-row">
                <FilterFields f={f} tab={tab} notebooks={notebooks} spreadsheets={spreadsheets} folders={folders} categories={categories} idPrefix="documents-filter" kindSelect={false} />
            </div>
            {layout && onLayout && (
                <SegmentedControl className="ml-auto hidden shrink-0 sm:inline-flex" label={t('doc_library.layout', 'Show as')} value={layout} onChange={onLayout}
                    options={[{ id: 'grid', label: t('doc_library.layout_grid', 'Cards'), icon: LayoutGrid }, { id: 'list', label: t('doc_library.layout_list', 'List'), icon: List }]} />
            )}
            <Button size="sm" icon={SlidersHorizontal} className="sm:hidden" onClick={() => setOpen(true)} data-testid="documents-filter-button">
                {active ? t('doc_redesign.filter.button_count', 'Filter ({count})', { count: active }) : t('doc_redesign.filter.button', 'Filter')}
            </Button>
            <Drawer open={open} onClose={() => setOpen(false)} title={t('doc_redesign.filter.title', 'Filter documents')}
                footer={<Button variant="primary" onClick={() => setOpen(false)}>{t('doc_redesign.filter.done', 'Show documents')}</Button>}>
                <div className="flex flex-col gap-3 [&>*]:w-full">
                    {open && <FilterFields f={f} tab={tab} notebooks={notebooks} spreadsheets={spreadsheets} folders={folders} categories={categories} idPrefix="documents-drawer" />}
                </div>
            </Drawer>
        </div>
        {tab === 'documents' && <TypeChips f={f} notebooks={notebooks} spreadsheets={spreadsheets} />}
        </div>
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

export function BulkBar({ count, folders, busy, onMove, onAddCategories, onClearCategories, onClear }: {
    count: number; folders: Folder[]; busy: boolean;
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
            <select className={CONTROL} value="" disabled={busy} aria-label={t('documents.library.move', 'Move to folder')} onChange={(e) => { if (e.target.value) onMove(e.target.value === 'root' ? null : e.target.value); }}>
                <option value="">{t('documents.library.move_to', 'Move to…')}</option>
                <option value="root">{t('documents.library.root', 'Not in a folder')}</option>
                {folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
            </select>
            <input className={`${CONTROL} w-56`} value={categories} onChange={(e) => setCategories(e.target.value)} placeholder={t('documents.library.categories_placeholder', 'Categories, separated by commas')} aria-label={t('documents.library.categories', 'Categories')} />
            <button type="button" className={BUTTON} disabled={busy || !added.length} onClick={() => { onAddCategories(added); setCategories(''); }}>{t('doc_gallery.add_categories', 'Add categories')}</button>
            <ClearCategories count={count} busy={busy} onClear={onClearCategories} />
            <button type="button" className="text-xs underline ml-auto text-[var(--text-secondary)]" onClick={onClear}>{t('documents.library.clear_selection', 'Clear selection')}</button>
        </div>
    );
}
