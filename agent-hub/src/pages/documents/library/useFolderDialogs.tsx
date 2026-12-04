// Making, renaming and deleting a folder of the library, with their dialogs; a new folder is confirmed with a toast.

import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { Dialog } from '@/ui/Dialog';
import { TextField } from '@/ui/fields';
import type { Folder } from '../documentQueries';
import type { LibraryPageState } from './useLibraryPage';

/** The name of a new folder ("New folder" in the page's menu, or inside another one) or of one being renamed. */
function FolderNameDialog({ title, initial = '', confirm, onClose, onSave, busy }: { title: string; initial?: string; confirm: string; onClose: () => void; onSave: (name: string) => Promise<unknown>; busy: boolean }) {
    const { t } = useTranslation();
    const [name, setName] = useState(initial);
    const save = () => { if (name.trim()) onSave(name.trim()).then(onClose, () => undefined); };
    return (
        <Dialog open onClose={onClose} title={title} primary={{ label: confirm, onClick: save, busy, disabled: !name.trim() }}>
            <form onSubmit={(ev) => { ev.preventDefault(); save(); }}>
                <TextField value={name} onChange={(ev) => setName(ev.target.value)} maxLength={120} className="w-full"
                    aria-label={t('documents.library.new_folder_name', 'New folder name')} data-testid="documents-new-folder-name" />
            </form>
        </Dialog>
    );
}

type FolderAsk = { what: 'new'; parent: Folder | null } | { what: 'rename'; folder: Folder };

/** Making, renaming and deleting a folder: what was asked for, and its dialog. */
export default function useFolderDialogs(p: LibraryPageState) {
    const { t, actions, f } = p;
    const [asked, setAsked] = useState<FolderAsk | null>(null);
    const close = () => setAsked(null);
    const refused = (e: unknown) => { p.fail(e); throw e; };
    const current = (p.folders.data || []).find((x) => x.id === f.folderId) || null;
    const dialog = asked && (asked.what === 'new' ? (
        <FolderNameDialog key={`new-${asked.parent?.id}`} title={asked.parent ? t('documents_library.folders.new_in', 'New folder in {name}', { name: asked.parent.name }) : t('doc_redesign.library.new_folder', 'New folder')}
            confirm={t('documents.library.create_folder', 'Create folder')} onClose={close} busy={actions.createFolder.isPending}
            onSave={(name) => actions.createFolder.mutateAsync({ name, parentId: asked.parent?.id ?? null })
                .then(() => { toast.success(t('documents_overview.folder_made', 'The folder "{name}" is made.', { name })); }, refused)} />
    ) : (
        <FolderNameDialog key={asked.folder.id} title={t('doc_redesign.rename.title', 'Rename')} initial={asked.folder.name}
            confirm={t('doc_redesign.rename.save', 'Save')} onClose={close} busy={actions.renameFolder.isPending}
            onSave={(name) => actions.renameFolder.mutateAsync({ id: asked.folder.id, name }).catch(refused)} />
    ));
    return {
        dialog,
        newHere: () => setAsked({ what: 'new', parent: current }),
        newIn: (parent: Folder) => setAsked({ what: 'new', parent }),
        rename: (folder: Folder) => setAsked({ what: 'rename', folder }),
        remove: (folder: Folder) => actions.deleteFolder.mutateAsync(folder.id).catch(refused),
    };
}
