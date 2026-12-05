/**
 * The library's "+": a document from a starter, a file or a photo from the
 * phone, or an empty Word, Excel or PowerPoint file that Bee fills in a chat.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { ActionMenu, type ActionMenuItem } from '@/shared/ui';

import type { useLibraryAdd } from '../hooks/useLibraryAdd';

export interface AddMenuProps {
    visible: boolean;
    onClose: () => void;
    onNewDocument: () => void;
    add: ReturnType<typeof useLibraryAdd>;
}

export function AddMenu({ visible, onClose, onNewDocument, add }: AddMenuProps) {
    const t = useTranslation();
    const items: ActionMenuItem[] = [
        { id: 'starter', label: t('documents.new', 'New document'), icon: 'FilePlus', onPress: onNewDocument },
        { id: 'upload', label: t('mobile.studio_documents.add_file', 'Add a file from this phone'), icon: 'Upload', disabled: add.busy, onPress: () => void add.fromFiles() },
        { id: 'photo', label: t('mobile.studio_documents.add_photo', 'Add a photo'), icon: 'Image', disabled: add.busy, onPress: () => void add.fromPhotos() },
        { id: 'word', label: t('mobile.studio_documents.blank_word', 'Empty Word file'), icon: 'FileText', disabled: add.busy, onPress: () => add.startBlank('word') },
        { id: 'excel', label: t('mobile.studio_documents.blank_excel', 'Empty Excel file'), icon: 'FileSpreadsheet', disabled: add.busy, onPress: () => add.startBlank('excel') },
        {
            id: 'powerpoint',
            label: t('mobile.studio_documents.blank_powerpoint', 'Empty PowerPoint file'),
            icon: 'Presentation',
            disabled: add.busy,
            onPress: () => add.startBlank('powerpoint'),
        },
    ];
    return <ActionMenu visible={visible} onClose={onClose} title={t('mobile.studio_documents.add_title', 'Add to Documents')} items={items} />;
}
