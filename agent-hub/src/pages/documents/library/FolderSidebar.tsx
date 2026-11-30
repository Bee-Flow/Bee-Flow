// The library's folders: all documents, the root, the folders of the folder
// being looked at, and deleting one (after a confirmation that says its
// documents move up, not away). A new folder is made from the page's menu:
// the column shows once there is a folder (GUI review 2026-11-30).

import { ChevronRight, Folder, Trash2 } from 'lucide-react';
import { useState } from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import useTranslation from '@/hooks/useTranslation';
import type { Folder as FolderRow } from '../documentQueries';

export interface FolderSidebarProps {
    folders: FolderRow[];
    folderId: string | undefined;
    onFolder: (id: string | undefined) => void;
    onDelete: (folder: FolderRow) => Promise<unknown>;
}

const ROW = 'w-full flex items-center gap-2 px-2.5 h-[34px] rounded-[var(--ui-radius-md)] text-[length:var(--ui-text-md)] text-left text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]';
const ACTIVE = 'bg-[var(--ui-bg-selected)] font-medium';

export default function FolderSidebar({ folders, folderId, onFolder, onDelete }: FolderSidebarProps) {
    const { t } = useTranslation();
    const [confirming, setConfirming] = useState<FolderRow | null>(null);
    const parent = folders.find((f) => f.id === folderId);
    const visible = folders.filter((f) => (f.parentId || null) === (folderId || null));
    return (
        <aside className="space-y-0.5" aria-label={t('documents.library.folders', 'Folders')}>
            <button type="button" className={`${ROW} ${folderId === undefined ? ACTIVE : ''}`} onClick={() => onFolder(undefined)}>{t('documents.library.all', 'All documents')}</button>
            <button type="button" className={`${ROW} ${folderId === '' ? ACTIVE : ''}`} onClick={() => onFolder('')}>{t('documents.library.root', 'Not in a folder')}</button>
            {parent && (
                <div className="flex items-center gap-1 px-2 text-sm text-[var(--text-primary)]">
                    <button type="button" className="underline text-[var(--text-tertiary)]" onClick={() => onFolder(parent.parentId || '')}>{t('documents.library.up', 'Up')}</button>
                    <ChevronRight size={14} aria-hidden="true" />
                    <span className="truncate flex-1">{parent.name}</span>
                    <button type="button" className="p-1 rounded hover:bg-[var(--item-hover-bg)]" aria-label={t('documents.library.delete_folder', 'Delete folder {name}', { name: parent.name })} onClick={() => setConfirming(parent)}>
                        <Trash2 size={13} aria-hidden="true" />
                    </button>
                </div>
            )}
            {visible.map((f) => (
                <button type="button" className={ROW} key={f.id} onClick={() => onFolder(f.id)}><Folder size={15} aria-hidden="true" />{f.name}</button>
            ))}
            <ConfirmDialog
                open={!!confirming}
                title={t('documents.library.delete_folder_title', 'Delete this folder?')}
                description={t('documents.library.delete_folder_desc', 'The documents and folders in "{name}" move up one level. Nothing else is deleted.', { name: confirming?.name || '' })}
                confirmLabel={t('documents.library.delete_folder_confirm', 'Delete folder')}
                cancelLabel={t('documents.cancel', 'Cancel')}
                destructive
                onConfirm={async () => {
                    const f = confirming;
                    if (!f) return;
                    // Only a folder that is gone is left; a refused delete stays where it is (the page says why).
                    const deleted = await onDelete(f).then(() => true, () => false);
                    setConfirming(null);
                    if (deleted) onFolder(f.parentId || '');
                }}
                onCancel={() => setConfirming(null)}
            />
        </aside>
    );
}
