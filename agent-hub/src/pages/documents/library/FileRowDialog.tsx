// "Move to a folder…" in a row's menu: where this one document lives (the folders as a list to pick from, the app's
// own look, not a browser drop-down) and what it is filed under, in one small dialog (the bulk bar does the same for a
// selection).

import { useState } from 'react';
import { Check, Folder as FolderIcon } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import { Dialog } from '@/ui/Dialog';
import { onRovingKeyDown } from '@/ui/rovingFocus';
import type { Folder, LibraryRow } from '../documentQueries';
import { parseCategories } from './categoryFiling';
import { folderOptions } from './folderPath';

const FIELD = 'h-[var(--ui-height-control)] w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]';

export interface FileRowDialogProps {
    row: LibraryRow;
    folders: Folder[];
    /** Categories already in use, offered while typing. */
    suggestions: string[];
    busy: boolean;
    onClose: () => void;
    onSave: (patch: { folderId: string | null; categories: string[] }) => void;
}

const CHOICE = cx('flex min-h-9 w-full min-w-0 items-center gap-2 rounded-[var(--ui-radius-md)] px-2.5 text-left text-[var(--ui-text)] hover:bg-[var(--ui-bg-subtle)] pointer-coarse:min-h-11', TEXT_MD, FOCUS_RING);

/** The folders to choose from, one Tab stop, the arrow keys moving; the chosen one marked. */
function FolderChoice({ value, options, onChange, label }: { value: string; options: Array<{ id: string; label: string }>; onChange: (id: string) => void; label: string }) {
    const ids = options.map((o) => o.id);
    return (
        <div role="radiogroup" aria-label={label} data-testid="file-row-folder" className="flex max-h-64 flex-col gap-0.5 overflow-y-auto rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] p-1">
            {options.map((o) => (
                <button key={o.id || 'none'} type="button" role="radio" aria-checked={value === o.id} tabIndex={value === o.id ? 0 : -1} data-roving
                    className={cx(CHOICE, value === o.id && 'bg-[var(--ui-bg-selected)] font-medium')} onClick={() => onChange(o.id)}
                    onKeyDown={(e) => onRovingKeyDown(e, ids, value, onChange)}>
                    <FolderIcon aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-muted)]" />
                    <span className="min-w-0 flex-1 truncate">{o.label}</span>
                    {value === o.id && <Check aria-hidden="true" className="size-4 shrink-0" />}
                </button>
            ))}
        </div>
    );
}

export default function FileRowDialog({ row, folders, suggestions, busy, onClose, onSave }: FileRowDialogProps) {
    const { t } = useTranslation();
    const [folderId, setFolderId] = useState(row.folderId || '');
    const [categories, setCategories] = useState((row.categories || []).join(', '));
    const options = [{ id: '', label: t('documents.library.root', 'Not in a folder') }, ...folderOptions(folders)];
    const save = () => onSave({ folderId: folderId || null, categories: parseCategories(categories) });
    return (
        <Dialog open onClose={onClose} title={t('documents_overview.move_folder_title', 'Move to a folder')}
            primary={{ label: t('doc_library.file.save', 'Save'), onClick: save, busy }}>
            <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
                <div className="flex flex-col gap-1 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]">
                    {t('doc_library.file.folder', 'Folder')}
                    <FolderChoice value={folderId} options={options} onChange={setFolderId} label={t('doc_library.file.folder', 'Folder')} />
                </div>
                <label className="flex flex-col gap-1 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)]">
                    {t('doc_library.file.categories', 'Categories, separated by commas')}
                    <input className={FIELD} list="file-row-categories" aria-label={t('documents.library.categories', 'Categories')} value={categories} onChange={(e) => setCategories(e.target.value)} data-testid="file-row-categories" />
                    <datalist id="file-row-categories">{suggestions.map((c) => <option key={c} value={c} />)}</datalist>
                </label>
            </form>
        </Dialog>
    );
}
