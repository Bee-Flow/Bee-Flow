/**
 * Adding to the library from the phone, as the web's "New" and drop zone do:
 * a file from the phone or a photo kept as it is (Word, Excel, PowerPoint,
 * PDF, a picture), or an empty Word, Excel or PowerPoint file that opens in a
 * new chat, where Bee makes it what the person asks for.
 */

import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';

import { describeError } from '@/core/api/errors';
import type { UploadFile } from '@/core/api/xhrUpload';
import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useToast } from '@/shared/ui';

import { useStartBlankFile, useUploadLibraryFile } from './libraryFiles';
import type { BlankFileKind } from '../api/libraryFiles';
import { chatRoute } from '../model/askBee';

function untitled(t: TranslateFn, kind: BlankFileKind): string {
    if (kind === 'excel') return t('documents_overview.new_file.excel_name', 'Untitled spreadsheet');
    if (kind === 'powerpoint') return t('documents_overview.new_file.powerpoint_name', 'Untitled presentation');
    return t('documents_overview.new_file.word_name', 'Untitled document');
}

export function useLibraryAdd() {
    const t = useTranslation();
    const router = useRouter();
    const { toast } = useToast();
    const onError = (error: Error) => toast(describeError(error).message, 'error');
    const upload = useUploadLibraryFile({
        onSuccess: (doc) => toast(t('mobile.studio_documents.file_added', '{name} is in Documents.', { name: doc?.name ?? '' }), 'success'),
        onError,
    });
    const blank = useStartBlankFile({ onSuccess: ({ conversationId }) => router.push(chatRoute(conversationId)), onError });

    const send = (file: UploadFile) => upload.mutate(file);
    const fromFiles = async () => {
        const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
        const asset = picked.canceled ? undefined : picked.assets[0];
        if (asset) send({ uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? 'application/octet-stream', size: asset.size ?? 0 });
    };
    const fromPhotos = async () => {
        const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
        const asset = picked.canceled ? undefined : picked.assets[0];
        if (asset) send({ uri: asset.uri, name: asset.fileName ?? 'photo.jpg', mimeType: asset.mimeType ?? 'image/jpeg', size: asset.fileSize ?? 0 });
    };
    const startBlank = (kind: BlankFileKind) =>
        blank.mutate({ kind, name: untitled(t, kind), sheetName: t('documents_overview.new_file.sheet_name', 'Sheet1') });

    return { fromFiles, fromPhotos, startBlank, busy: upload.isPending || blank.isPending };
}
