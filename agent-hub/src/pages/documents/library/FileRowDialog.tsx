// "Folder and categories…" in a row's menu: where this one document lives and what it is filed under,
// in one small dialog (the bulk bar does the same for a selection).

import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import type { Folder, LibraryRow } from '../documentQueries';
import { parseCategories } from './categoryFiling';

const FIELD = 'h-[var(--ui-height-control)] w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]';

/** A folder by its path, so two folders of one name in different places differ. */
function pathOf(folder: Folder, folders: Folder[]): string {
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

export interface FileRowDialogProps {
    row: LibraryRow;
    folders: Folder[];
    /** Categories already in use, offered while typing. */
    suggestions: string[];
    busy: boolean;
    onClose: () => void;
    onSave: (patch: { folderId: string | null; categories: string[] }) => void;
}

export default function FileRowDialog({ row, folders, suggestions, busy, onClose, onSave }: FileRowDialogProps) {
    const { t } = useTranslation();
    const [folderId, setFolderId] = useState(row.folderId || '');
    const [categories, setCategories] = useState((row.categories || []).join(', '));
    const options = folders.map((f) => ({ id: f.id, label: pathOf(f, folders) })).sort((a, b) => a.label.localeCompare(b.label));
    const save = () => onSave({ folderId: folderId || null, categories: parseCategories(categories) });
    return (
        <Dialog open onClose={onClose} title={t('doc_library.file.title', 'Folder and categories')}
            primary={{ label: t('doc_library.file.save', 'Save'), onClick: save, busy }}>
            <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
                <label className="flex flex-col gap-1 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]">
                    {t('doc_library.file.folder', 'Folder')}
                    <select className={FIELD} value={folderId} onChange={(e) => setFolderId(e.target.value)} data-testid="file-row-folder">
                        <option value="">{t('documents.library.root', 'Not in a folder')}</option>
                        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                    </select>
                </label>
                <label className="flex flex-col gap-1 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]">
                    {t('doc_library.file.categories', 'Categories, separated by commas')}
                    <input className={FIELD} list="file-row-categories" value={categories} onChange={(e) => setCategories(e.target.value)} data-testid="file-row-categories" />
                    <datalist id="file-row-categories">{suggestions.map((c) => <option key={c} value={c} />)}</datalist>
                </label>
            </form>
        </Dialog>
    );
}
