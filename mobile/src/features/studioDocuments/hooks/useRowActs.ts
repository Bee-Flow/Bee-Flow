/**
 * What a library row can do besides open: ask Bee about it (a document in a
 * new chat beside it, a file put into a chat by the server) and download it
 * (a Bee Flow kind in the format it exports to, a file as itself). Failures
 * are toasts; the person stays where they are.
 */

import { useRouter } from 'expo-router';

import { describeError } from '@/core/api/errors';
import { useToast } from '@/shared/ui';

import { useAskAboutFile } from './libraryFiles';
import { shareStudioDocument } from '../api/endpoints';
import { shareFileVersion } from '../api/libraryFiles';
import { askBeeRoute, chatRoute } from '../model/askBee';
import { exportOf, fileDownload } from '../model/exports';
import type { StudioDocumentRow } from '../model/types';

type Row = Pick<StudioDocumentRow, 'id' | 'name' | 'docType' | 'kind' | 'file'>;

export function useRowActs() {
    const router = useRouter();
    const { toast } = useToast();
    const onError = (error: unknown) => toast(describeError(error).message, 'error');
    const askFile = useAskAboutFile({ onSuccess: (conversationId) => router.push(chatRoute(conversationId)), onError });

    const askBee = (row: Row) => {
        if (row.docType === 'file') askFile.mutate(row.id);
        else router.push(askBeeRoute(row));
    };
    const canDownload = (row: Row) => row.docType === 'file' || exportOf(row) !== null;
    const download = (row: Row) => {
        if (row.docType === 'file') {
            const { fileName, mimeType } = fileDownload(row.name, row.file?.format ?? '');
            shareFileVersion(row.id, fileName, mimeType, null).catch(onError);
            return;
        }
        const format = exportOf(row);
        if (format) shareStudioDocument(row.id, row.name, format).catch(onError);
    };
    return { askBee, canDownload, download, asking: askFile.isPending };
}
