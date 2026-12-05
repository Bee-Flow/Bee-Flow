/**
 * One file of a chat, with its versions: the version's PDF rendition (the
 * phone's own viewer opens it), the file itself to share or save, and "Restore
 * this version" on an older one. Reached from a file card's Open and from the
 * chat's file list. The versions are read from the conversation's own messages,
 * as the web's panel beside the chat does.
 */

import { Stack, useRouter } from 'expo-router';
import React, { useMemo, type ReactNode } from 'react';

import { useTranslation } from '@/core/i18n';
import { EmptyState, ErrorState, LoadingState, Screen, ScreenHeader } from '@/shared/ui';

import { FileVersionsView } from '../components/files/FileVersionsView';
import { useConversation } from '../hooks/queries';
import { chatFileRows, rowNamed } from '../model/chatFiles';

export interface ChatFileScreenProps {
    id: string | undefined;
    name: string | undefined;
    /** The version to look at first; the newest without one. */
    version?: number;
}

export function ChatFileScreen({ id, name, version }: ChatFileScreenProps) {
    const t = useTranslation();
    const router = useRouter();
    const conversationId = id ?? '';
    const query = useConversation(conversationId || null);
    const rows = useMemo(() => chatFileRows(query.data?.messages ?? []), [query.data]);
    const row = name ? rowNamed(rows, name) : null;

    const frame = (body: ReactNode) => (
        <Screen edges={['top', 'bottom']}>
            <Stack.Screen options={{ headerShown: false }} />
            <ScreenHeader title={row?.name ?? name ?? t('chat.files.file', 'File')} />
            {body}
        </Screen>
    );
    if (query.isLoading) return frame(<LoadingState />);
    if (query.isError) return frame(<ErrorState error={query.error} onRetry={() => void query.refetch()} />);
    if (!row || row.versions.length === 0) {
        return frame(
            <EmptyState
                icon="FileText"
                title={t('mobile.chat.file_gone_title', 'This file is not in the chat any more')}
                message={t('mobile.chat.file_gone_message', 'Go back to the chat and open it from there.')}
                actionLabel={t('chat_sources.back', 'Back to the chat')}
                onAction={() => router.back()}
            />,
        );
    }
    return frame(<FileVersionsView conversationId={conversationId} versions={row.versions} firstVersion={version} />);
}
