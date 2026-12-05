/**
 * A library file's overflow, as the web's file menu: ask Bee (the file in a
 * new chat, where a change becomes its next version), download the newest,
 * add a new version from the phone (for whoever may change it), make a page
 * to type in from a Word or PDF file (the file stays as it is), and archive.
 */

import * as DocumentPicker from 'expo-document-picker';
import { useRouter } from 'expo-router';
import React from 'react';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { ActionMenu, useToast, type ActionMenuItem } from '@/shared/ui';

import type { LibraryFileView } from '../api/libraryReaders';
import { useConvertFile, useUploadFileVersion } from '../hooks/libraryFiles';
import { useDeleteStudioDocument } from '../hooks/mutations';
import { useArchiveConfirm } from '../hooks/useArchiveConfirm';
import { useRowActs } from '../hooks/useRowActs';
import { canConvert } from '../model/exports';
import { documentRoute } from '../model/openRoute';

export interface FileMenuProps {
    view: LibraryFileView;
    visible: boolean;
    onClose: () => void;
    onDownload: () => void;
}

function useFileActs(view: LibraryFileView) {
    const t = useTranslation();
    const router = useRouter();
    const { toast } = useToast();
    const onError = (error: Error) => toast(describeError(error).message, 'error');
    const confirmArchive = useArchiveConfirm();
    const rowActs = useRowActs();
    const version = useUploadFileVersion(view.id, { onSuccess: () => toast(t('mobile.studio_documents.version_added', 'New version added.'), 'success'), onError });
    const convert = useConvertFile(view.id, { onSuccess: (doc) => doc && router.push(documentRoute(doc)), onError });
    const archive = useDeleteStudioDocument({ onSuccess: () => router.back(), onError });
    const addVersion = async () => {
        const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
        const asset = picked.canceled ? undefined : picked.assets[0];
        if (asset) version.mutate({ uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? 'application/octet-stream', size: asset.size ?? 0 });
    };
    return {
        askBee: () => rowActs.askBee({ id: view.id, name: view.name, docType: 'file', kind: 'document', file: view.file }),
        addVersion,
        convert: () => convert.mutate(null),
        archive: async () => {
            if (await confirmArchive(view.name)) archive.mutate(view.id);
        },
    };
}

export function FileMenu({ view, visible, onClose, onDownload }: FileMenuProps) {
    const t = useTranslation();
    const acts = useFileActs(view);
    const items: ActionMenuItem[] = [
        { id: 'ask', label: t('project_chat_hints.ask_ai', 'Ask Bee about this'), icon: 'Sparkles', onPress: acts.askBee },
        { id: 'download', label: t('chat_file_viewer.download', 'Download'), icon: 'Download', onPress: onDownload },
        ...(view.canEdit ? [{ id: 'version', label: t('mobile.studio_documents.add_version', 'Add a new version from this phone'), icon: 'Upload' as const, onPress: () => void acts.addVersion() }] : []),
        ...(canConvert(view.file?.format ?? '')
            ? [{ id: 'convert', label: t('documents_overview.menu.convert_copy', 'Make a copy to type in (the file stays as it is)'), icon: 'FileText' as const, onPress: acts.convert }]
            : []),
        ...(view.canEdit
            ? [{ id: 'archive', label: t('mobile.studio_documents.archive_document', 'Archive document'), icon: 'Trash2' as const, destructive: true, onPress: () => void acts.archive() }]
            : []),
    ];
    return <ActionMenu visible={visible} onClose={onClose} title={view.name} items={items} />;
}
