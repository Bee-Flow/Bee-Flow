/**
 * Naming a folder of the Library: a new one, or a new name for one. The
 * server takes 1 to 120 characters; a project has only so many folders, and
 * a refusal is said in describeError's words.
 */

import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { FormSheet } from '@/shared/patterns';
import { TextField } from '@/shared/ui';

import { FOLDER_NAME_MAX, folderNameValid } from '../model/folders';
import type { DocumentFolder } from '../model/types';

export function FolderSheet({ folder, pending, error, onSave, onClose }: {
    /** The folder to rename; null names a new one. */
    folder: DocumentFolder | null;
    pending: boolean;
    error: unknown;
    onSave: (name: string) => void;
    onClose: () => void;
}) {
    const t = useTranslation();
    const [name, setName] = useState(folder?.name ?? '');
    return (
        <FormSheet
            visible
            onClose={onClose}
            title={folder ? t('doc_folders.folder_rename', 'Rename folder {name}', { name: folder.name }) : t('doc_folders.folder_new', 'New folder')}
            submitLabel={t('doc_folders.folder_save', 'Save')}
            onSubmit={() => onSave(name.trim())}
            canSubmit={folderNameValid(name)}
            submitting={pending}
            error={error}
        >
            <TextField
                label={folder ? t('doc_folders.folder_rename_name', 'New name of the folder') : t('doc_folders.folder_new_name', 'Name of the new folder')}
                value={name}
                onChangeText={setName}
                maxLength={FOLDER_NAME_MAX}
                autoFocus
                testID="folder-name"
            />
        </FormSheet>
    );
}
