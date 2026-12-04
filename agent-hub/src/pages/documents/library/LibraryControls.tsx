// The library's controls: the reader's choice of cards or rows (kept on this device), and the bar that acts on the
// selected documents (move to a folder, add categories, or clear them after a confirmation).

import { useState } from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import useTranslation from '@/hooks/useTranslation';
import { FIELD, Select } from '@/ui/fields';
import scopedStorage from '@/utils/scopedStorage';
import type { Folder } from '../documentQueries';
import { parseCategories } from './categoryFiling';
import { folderOptions } from './folderPath';

const BUTTON = 'inline-flex items-center gap-1.5 h-9 px-3 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] text-[length:var(--ui-text-sm)] font-medium text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] disabled:opacity-50';

/** Cards or rows: the reader's own choice, kept on this device (cards until they choose). */
export type LibraryLayout = 'grid' | 'list';
const LAYOUT_KEY = 'documents.libraryLayout';

export function useLibraryLayout(): [LibraryLayout, (next: LibraryLayout) => void] {
    const [layout, setLayout] = useState<LibraryLayout>(() => (scopedStorage.getItem(LAYOUT_KEY) === 'list' ? 'list' : 'grid'));
    return [layout, (next) => { setLayout(next); scopedStorage.setItem(LAYOUT_KEY, next); }];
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
