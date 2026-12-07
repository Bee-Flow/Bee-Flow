/**
 * The files of the person's chats, a window of conversations at a time ("Also
 * show files from older chats" asks for the next), as library items; and what
 * a chat file can do: open it (a Word, Excel or PowerPoint file as the
 * converter's PDF), keep it in Documents with its versions.
 */

import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';

import { describeError } from '@/core/api/errors';
import { shareServerFile } from '@/core/api/shareFile';
import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useToast } from '@/shared/ui';

import { fetchMyFiles, keepChatFile } from '../api/chatFiles';
import { studioDocumentKeys } from '../api/keys';
import { fetchPdfRendition } from '../api/libraryFiles';
import { chatFileItems, type ChatFileItem } from '../model/chatFiles';
import { fileDownload } from '../model/exports';

export function useChatFiles() {
    const query = useInfiniteQuery({
        queryKey: [...studioDocumentKeys.all, 'chat-files'],
        initialPageParam: null as string | null,
        queryFn: ({ pageParam, signal }) => fetchMyFiles(pageParam, signal),
        getNextPageParam: (last) => (last.more && last.before ? last.before : undefined),
        staleTime: 30_000,
    });
    const items: ChatFileItem[] | undefined = query.data ? chatFileItems(query.data.pages.flatMap((p) => p.conversations)) : undefined;
    return { ...query, items };
}

function keptWords(t: TranslateFn, already: boolean, item: ChatFileItem): string {
    if (already) return t('mobile.studio_documents.already_kept', 'This file is in Documents already.');
    if (item.conversation.projectId) return t('documents_overview.saved_to_project', '"{name}" is in the project\'s Library.', { name: item.name });
    return t('mobile.studio_documents.kept', 'Kept in Documents, with its versions.');
}

const OFFICE = new Set(['word', 'excel', 'powerpoint']);
const MIME_OF: Record<string, string> = { pdf: 'pdf', image: 'png' };

export function useChatFileActs() {
    const t = useTranslation();
    const { toast } = useToast();
    const queryClient = useQueryClient();
    const [busy, setBusy] = useState(false);
    const fail = (error: unknown) => toast(describeError(error).message, 'error');
    const shareItself = (item: ChatFileItem) => {
        const ending = item.name.split('.').pop()?.toLowerCase() ?? MIME_OF[item.family] ?? '';
        const { mimeType } = fileDownload(item.name, ending === 'jpg' ? 'jpeg' : ending);
        return shareServerFile(item.url, item.name, mimeType);
    };
    const openNow = async (item: ChatFileItem) => {
        if (!OFFICE.has(item.family) || !item.storageKey) return shareItself(item);
        const rendition = await fetchPdfRendition(item.storageKey, `${item.name.replace(/\.[a-z0-9]{2,5}$/i, '')}.pdf`);
        if (rendition.kind === 'unavailable') return shareItself(item);
        if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(rendition.uri, { mimeType: 'application/pdf', dialogTitle: item.name });
    };
    const open = (item: ChatFileItem) => {
        if (!item.url && !item.storageKey) return;
        setBusy(true);
        openNow(item)
            .catch(fail)
            .finally(() => setBusy(false));
    };
    const keep = useMutation({
        // A project chat's file goes to that project, as on the web and from the chat's own file card.
        mutationFn: (item: ChatFileItem) => keepChatFile(item.conversation.id, item.name, item.conversation.projectId),
        onSuccess: (kept, item) => {
            void queryClient.invalidateQueries({ queryKey: [...studioDocumentKeys.all, 'list'] });
            toast(keptWords(t, kept.already, item), 'success');
        },
        onError: fail,
    });
    return { open, keep: (item: ChatFileItem) => keep.mutate(item), busy: busy || keep.isPending };
}
