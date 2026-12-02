// "Put in a project folder…": which of the project's folders one document is in, or a new one named on the spot.
// The folders are the team's (api/queries/projectDocumentFolders.ts); everyone on the project sees the same ones.

import { useState } from 'react';
import { useDocumentFolderActions, useDocumentFolders, type DocumentFolder } from '@/api/queries/projectDocumentFolders';
import { projectErrorText } from '@/components/projects/workspace/projectErrorText';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { Dialog } from '@/ui/Dialog';
import { TextField } from '@/ui/fields';

const NONE = '';
const NEW = '__new__';
const NAME_MAX = 120;

/** A "new" folder by the name of one that exists is that folder: no second one of the same name. */
const sameName = (folders: DocumentFolder[], name: string) => folders.find((f) => f.name.trim().toLowerCase() === name.toLowerCase());

function Choice({ label, checked, onPick }: { label: string; checked: boolean; onPick: () => void }) {
    return (
        <label className={cx('flex cursor-pointer items-center gap-2 rounded-[var(--ui-radius-md)] px-2 py-1.5 hover:bg-[var(--ui-bg-subtle)]', TEXT_SM)}>
            <input type="radio" name="project-folder" checked={checked} onChange={onPick} className={cx('accent-[var(--ui-primary)]', FOCUS_RING)} />
            <span className="truncate">{label}</span>
        </label>
    );
}

export default function ProjectFolderDialog({ projectId, doc, onClose }: { projectId: string; doc: { id: string; name: string }; onClose: () => void }) {
    const { t } = useTranslation();
    const query = useDocumentFolders(projectId);
    const { create, place } = useDocumentFolderActions(projectId);
    const [picked, setPicked] = useState<string | null>(null);
    const [newName, setNewName] = useState('');
    const [error, setError] = useState<string | null>(null);
    const folders = query.data?.folders ?? [];
    const current = query.data?.placements[doc.id] ?? NONE;
    const choice = picked ?? current;
    const name = newName.trim();

    const target = async (): Promise<string | null> => {
        if (choice !== NEW) return choice || null;
        const existing = sameName(folders, name);
        if (existing) return existing.id;
        const made = (await create.mutateAsync(name)) as { folder?: { id?: string } } | null;
        return made?.folder?.id ?? null;
    };
    const save = async () => {
        setError(null);
        try {
            await place.mutateAsync({ documentId: doc.id, folderId: await target() });
            onClose();
            toast.success(choice === NONE
                ? t('documents_library.folder.taken_out', '"{name}" is not in a folder now.', { name: doc.name })
                : t('documents_library.folder.placed', '"{name}" is in {folder} now.', { name: doc.name, folder: choice === NEW ? name : folders.find((f) => f.id === choice)?.name || '' }));
        } catch (e) {
            setError(projectErrorText(t, e, t('doc_folders.folder_failed', 'That did not work. Try again.')));
        }
    };
    return (
        <Dialog open onClose={onClose} title={t('documents_library.folder.title', 'Put "{name}" in a folder', { name: doc.name })}
            description={t('documents_library.folder.hint', 'Everyone in the project sees the same folders.')}
            primary={{ label: t('documents_library.folder.save', 'Save'), onClick: () => void save(), busy: create.isPending || place.isPending, disabled: query.isPending || (choice === NEW && !name) }}>
            {query.isError
                ? <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{t('documents_library.folder.load_failed', 'The folders could not be loaded. Close this and try again.')}</p>
                : (
                    <fieldset className="m-0 flex max-h-64 flex-col overflow-y-auto border-0 p-0" data-testid="project-folder-choices">
                        <legend className="sr-only">{t('doc_folders.folders_label', 'Folders')}</legend>
                        <Choice label={t('doc_folders.folder_none', 'No folder')} checked={choice === NONE} onPick={() => setPicked(NONE)} />
                        {folders.map((f) => <Choice key={f.id} label={f.name} checked={choice === f.id} onPick={() => setPicked(f.id)} />)}
                        <Choice label={t('documents_library.folder.new', 'A new folder')} checked={choice === NEW} onPick={() => setPicked(NEW)} />
                    </fieldset>
                )}
            {choice === NEW && (
                <TextField value={newName} maxLength={NAME_MAX} onChange={(e) => setNewName(e.target.value)} className="mt-2 w-full"
                    aria-label={t('doc_folders.folder_new_name', 'Name of the new folder')} placeholder={t('doc_folders.folder_new_name', 'Name of the new folder')} />
            )}
            {error && <p role="alert" className={cx('m-0 mt-2 text-[var(--ui-danger)]', TEXT_SM)}>{error}</p>}
        </Dialog>
    );
}
